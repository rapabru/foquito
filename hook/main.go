// Packaged counterpart of installer/claude-light-hook.mjs, for machines without
// Node. Both must behave the same: installer/test/hook-parity.test.js runs the
// same cases against each one.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	defaultPort    = 7777
	requestTimeout = 1 * time.Second
	hardLimit      = 2 * time.Second
	maxHealthBytes = 16 * 1024
)

func main() {
	time.AfterFunc(hardLimit, func() { os.Exit(0) })
	// An unrecovered panic exits with 2, which the session takes as "block this
	// action". recover only covers this goroutine, so forward must not start others.
	defer func() { _ = recover() }()

	body, err := io.ReadAll(os.Stdin)
	if err != nil || len(body) == 0 {
		return
	}
	forward(portFrom(os.Args[1:], os.Getenv("CLAUDE_LIGHT_PORT")), body)
}

// Requests are written by hand because net/http more than doubles the binary,
// starts its own goroutines and honours HTTP_PROXY by default.
func forward(port int, body []byte) {
	// One deadline for both requests: with one each, a slow server would hold the
	// session for twice as long.
	deadline := time.Now().Add(requestTimeout)
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	if !isClaudeLight(addr, deadline) {
		return
	}
	conn, err := dial(addr, deadline)
	if err != nil {
		return
	}
	defer conn.Close()

	head := fmt.Sprintf("POST /hook HTTP/1.1\r\nHost: %s\r\nContent-Type: application/json\r\n"+
		"Content-Length: %d\r\nConnection: close\r\n\r\n", addr, len(body))
	if _, err := conn.Write(append([]byte(head), body...)); err != nil {
		return
	}
	// Waiting for the answer keeps events in order: the next hook only runs once
	// the daemon has handled this one.
	io.Copy(io.Discard, conn)
}

func dial(addr string, deadline time.Time) (net.Conn, error) {
	dialer := net.Dialer{Deadline: deadline}
	conn, err := dialer.Dial("tcp", addr)
	if err != nil {
		return nil, err
	}
	return conn, conn.SetDeadline(deadline)
}

// The event carries the text of the prompts, so it must not reach another program
// that took the port. This catches a wrong port, not a program that pretends to be
// claude-light.
func isClaudeLight(addr string, deadline time.Time) bool {
	conn, err := dial(addr, deadline)
	if err != nil {
		return false
	}
	defer conn.Close()

	if _, err := fmt.Fprintf(conn, "GET /health HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n", addr); err != nil {
		return false
	}
	return isHealthResponse(io.LimitReader(conn, maxHealthBytes))
}

func isHealthResponse(r io.Reader) bool {
	br := bufio.NewReader(r)
	status, err := br.ReadString('\n')
	if fields := strings.Fields(status); err != nil || len(fields) < 2 ||
		!strings.HasPrefix(fields[0], "HTTP/1.") || fields[1] != "200" {
		return false
	}

	// The daemon always sends Content-Length. Waiting for the end of the connection
	// instead would hang on a server that ignores "Connection: close".
	length := -1
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return false
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		name, value, _ := strings.Cut(line, ":")
		if strings.EqualFold(name, "Content-Length") {
			if length, err = strconv.Atoi(strings.TrimSpace(value)); err != nil {
				return false
			}
		}
	}
	if length < 0 || length > maxHealthBytes {
		return false
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(br, body); err != nil {
		return false
	}
	// A map and not a struct: struct fields also match "Name" and "NAME".
	var health map[string]any
	return json.Unmarshal(body, &health) == nil && health["name"] == "claude-light"
}

// A bad --port falls back to the default, not to the environment, as in the .mjs.
func portFrom(args []string, env string) int {
	raw := env
	if i := slices.Index(args, "--port"); i != -1 {
		raw = ""
		if i+1 < len(args) {
			raw = args[i+1]
		}
	}
	n := parseNumber(strings.TrimSpace(raw))
	if n != math.Trunc(n) || n < 1 || n > 65535 {
		return defaultPort
	}
	return int(n)
}

// Follows JavaScript's Number(), which the .mjs uses, NaN included: "7795.0",
// "1e4" and "0x1E73" are valid, and "0777" is decimal. ParseInt with base 0
// would read that last one as octal.
func parseNumber(s string) float64 {
	if len(s) > 2 {
		base := map[string]int{"0x": 16, "0o": 8, "0b": 2}[strings.ToLower(s[:2])]
		if base != 0 {
			n, err := strconv.ParseUint(s[2:], base, 32)
			if err != nil {
				return math.NaN()
			}
			return float64(n)
		}
	}
	n, err := strconv.ParseFloat(s, 64)
	// ParseFloat also takes "7_795" and signed hex, which Number() rejects.
	if err != nil || strings.ContainsAny(s, "_xX") {
		return math.NaN()
	}
	return n
}

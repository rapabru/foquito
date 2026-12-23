package main

import (
	"strings"
	"testing"
	"testing/iotest"
)

func TestPortFrom(t *testing.T) {
	cases := []struct {
		name string
		args []string
		env  string
		want int
	}{
		{"nothing set", nil, "", 7777},
		{"--port", []string{"--port", "7795"}, "", 7795},
		{"environment", nil, "7796", 7796},
		{"--port wins over the environment", []string{"--port", "7795"}, "7796", 7795},
		{"--port without a value ignores the environment", []string{"--port"}, "7796", 7777},
		{"invalid --port ignores the environment", []string{"--port", "abc"}, "7796", 7777},
		{"first --port wins", []string{"--port", "7795", "--port", "7796"}, "", 7795},
		{"--port=N is not supported", []string{"--port=7795"}, "", 7777},
	}
	for _, c := range cases {
		if got := portFrom(c.args, c.env); got != c.want {
			t.Errorf("%s: got %d, want %d", c.name, got, c.want)
		}
	}
}

// Expected values are what the .mjs gives for the same text.
func TestPortFromMatchesJavaScriptNumber(t *testing.T) {
	cases := map[string]int{
		"1": 1, "65535": 65535, "0": 7777, "65536": 7777, "-1": 7777,
		"": 7777, "   ": 7777, " 7795 ": 7795, "\t7795\n": 7795, "77 95": 7777,
		"7795.0": 7795, "7795.": 7795, "7795.5": 7777, "+7795": 7795, "1e4": 10000,
		"0x1E73": 7795, "0X1e73": 7795, "0o17163": 7795, "0b11": 3,
		"0x": 7777, "+0x1E73": 7777, "+0x1E73p0": 7777, "0x1E_73": 7777, "0777": 777, "07795": 7795,
		"7_795": 7777, "7795abc": 7777, "NaN": 7777, "Infinity": 7777, "1e400": 7777,
	}
	for raw, want := range cases {
		if got := portFrom([]string{"--port", raw}, ""); got != want {
			t.Errorf("%q: got %d, want %d", raw, got, want)
		}
	}
}

func TestIsHealthResponse(t *testing.T) {
	const ok = `{"ok":true,"name":"claude-light"}` // 33 bytes
	cases := []struct {
		name     string
		response string
		want     bool
	}{
		{"daemon", "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 33\r\n\r\n" + ok, true},
		{"lower case header, no space, no reason", "HTTP/1.1 200\r\ncontent-length:33\r\n\r\n" + ok, true},
		{"bytes after the body are ignored", "HTTP/1.1 200 OK\r\nContent-Length: 33\r\n\r\n" + ok + "x", true},
		{"empty", "", false},
		{"only the status line", "HTTP/1.1 200 OK\r\n", false},
		{"not HTTP", "ICY 200 OK\r\nContent-Length: 33\r\n\r\n" + ok, false},
		{"other status", "HTTP/1.1 404 Not Found\r\nContent-Length: 33\r\n\r\n" + ok, false},
		{"no length", "HTTP/1.1 200 OK\r\n\r\n" + ok, false},
		{"negative length", "HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n" + ok, false},
		{"length that is not a number", "HTTP/1.1 200 OK\r\nContent-Length: abc\r\n\r\n" + ok, false},
		{"length over the limit", "HTTP/1.1 200 OK\r\nContent-Length: 999999999999\r\n\r\n" + ok, false},
		{"body cut short", "HTTP/1.1 200 OK\r\nContent-Length: 34\r\n\r\n" + ok, false},
		{"empty body", "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n", false},
	}
	for _, c := range cases {
		// One byte at a time: the answer may come split anywhere.
		if got := isHealthResponse(iotest.OneByteReader(strings.NewReader(c.response))); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

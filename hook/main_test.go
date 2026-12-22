package main

import "testing"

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

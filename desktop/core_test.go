package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCache(t *testing.T) {
	dir := t.TempDir()
	home = dir
	t.Setenv("HOME", dir)
	t.Setenv("XDG_CACHE_HOME", dir)
	t.Setenv("LocalAppData", dir)
	if e := install(); e != nil {
		t.Fatal(e)
	}
	p := filepath.Join(cache, "runtime", "node.exe")
	b, e := os.ReadFile(p)
	if e != nil || !bytes.HasPrefix(b, []byte("MZ")) {
		t.Fatal("runtime")
	}
	if e = write(filepath.Join(cache, "app", "server.js"), []byte("bad")); e != nil {
		t.Fatal(e)
	}
	if e = install(); e != nil {
		t.Fatal(e)
	}
	file, _ := os.ReadFile(filepath.Join(cache, "app", "server.js"))
	if len(file) < 1000 {
		t.Fatal("repair")
	}
	if savePassword("example secret") != nil || !matches("example secret") || matches("wrong") {
		t.Fatal("password")
	}
	version = "1.2.0"
	path := "../dist/采购评审专家抽取管理平台.exe"
	if exist(path) {
		if msg, e := checkUpdate(path); e != nil || !strings.Contains(msg, "有可用更新") {
			t.Fatal(msg, e)
		}
	}
	sample := []byte("MZ")
	foot := fmt.Sprintf("%-128s", fmt.Sprintf("PRP-WIN64 1.3.0 %x", sha256.Sum256(sample)))
	test := filepath.Join(dir, "new.exe")
	write(test, append(sample, foot...))
	if _, e = checkUpdate(test); e != nil {
		t.Fatal(e)
	}
	write(test, append([]byte("ZZ"), foot...))
	if _, e = checkUpdate(test); e == nil {
		t.Fatal("tamper")
	}
}

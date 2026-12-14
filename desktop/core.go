package main

import (
	"archive/zip"
	"bytes"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

//go:embed bundle.zip
var bundle []byte
var version string
var home, exe, cache string

type snapshot struct {
	Running, Initial, Incoming, Paused, Daily, Draw, Https bool
	Started, Free, Last, Crash                             float64
	People, Records, Port                                  int
	Addresses                                              []string
}

func (s snapshot) url(ip string) string {
	proto := "http"
	if s.Https {
		proto = "https"
	}
	return fmt.Sprintf("%s://%s:%d", proto, ip, s.Port)
}
func exist(name string) bool { _, e := os.Stat(name); return e == nil }
func install() error {
	base, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	sum := sha256.Sum256(bundle)
	cache = filepath.Join(base, "PRP", hex.EncodeToString(sum[:10]))
	reader, err := zip.NewReader(bytes.NewReader(bundle), int64(len(bundle)))
	if err != nil {
		return err
	}
	for _, src := range reader.File {
		if !filepath.IsLocal(src.Name) {
			return errors.New("内置路径无效")
		}
		path := filepath.Join(cache, filepath.FromSlash(src.Name))
		stream, err := src.Open()
		if err != nil {
			return err
		}
		payload, err := io.ReadAll(stream)
		stream.Close()
		if err != nil {
			return err
		}
		if old, err := os.ReadFile(path); err == nil && bytes.Equal(old, payload) {
			continue
		}
		if err = write(path, payload); err != nil {
			return err
		}
	}
	return nil
}
func write(path string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), "stage-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}
func passwordFile() string { return filepath.Join(home, "config", "console.key") }
func derive(p string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, p, salt, 600000, 32)
}
func savePassword(p string) error {
	salt := make([]byte, 24)
	rand.Read(salt)
	key, err := derive(p, salt)
	if err != nil {
		return err
	}
	return write(passwordFile(), append(salt, key...))
}
func matches(p string) bool {
	b, e := os.ReadFile(passwordFile())
	if e != nil || len(b) != 56 {
		return false
	}
	key, e := derive(p, b[:24])
	return e == nil && subtle.ConstantTimeCompare(b[24:], key) == 1
}

// Offline comparison never executes the selected file.
func checkUpdate(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	const size = 128
	end, err := f.Seek(-size, io.SeekEnd)
	if err != nil {
		return "", err
	}
	tail := make([]byte, size)
	if _, err = io.ReadFull(f, tail); err != nil {
		return "", err
	}
	info := strings.Fields(string(tail))
	bad := errors.New("文件不是本平台的有效升级包，或校验不一致")
	if len(info) != 3 || info[0] != "PRP-WIN64" {
		return "", bad
	}
	h := sha256.New()
	if _, err = io.Copy(h, io.NewSectionReader(f, 0, end)); err != nil {
		return "", err
	}
	if hex.EncodeToString(h.Sum(nil)) != info[2] {
		return "", bad
	}
	v := strings.Split(info[1], ".")
	if len(v) != 3 {
		return "", bad
	}
	newer := false
	for i, part := range strings.Split(version, ".") {
		a, err := strconv.Atoi(v[i])
		if err != nil {
			return "", bad
		}
		b, _ := strconv.Atoi(part)
		if a != b {
			newer = a > b
			break
		}
	}
	message := "没有更高版本。"
	if newer {
		message = "有可用更新。先点击“退出并停服”，再用此文件替换原 EXE。请保留同目录中的数据、配置和备份。"
	}
	return "当前版本 " + version + "　所选版本 " + info[1] + "\n" + message, nil
}
func decode(b []byte) (snapshot, error) {
	var s snapshot
	err := json.Unmarshal(b, &s)
	return s, err
}

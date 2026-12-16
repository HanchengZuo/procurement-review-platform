package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/lxn/walk"
	. "github.com/lxn/walk/declarative"
	"github.com/lxn/win"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const title = "采购评审专家抽取管理平台"
const startKey = `Software\Microsoft\Windows\CurrentVersion\Run`
const entry = "ProcurementReviewPlatform"

var (
	mw                                        *walk.MainWindow
	tray                                      *walk.NotifyIcon
	current                                   snapshot
	state, stats, space, last, note, localURL *walk.Label
	port                                      *walk.LineEdit
	lan                                       *walk.ComboBox
	daily, draw, auto                         *walk.CheckBox
	startBtn, stopBtn, applyBtn, moveBtn      *walk.PushButton
	busy, first, asking, locked, low, exiting bool
	accent                                    = walk.RGB(30, 89, 216)
	muted                                     = walk.RGB(81, 99, 127)
)

func msg(text string)  { walk.MsgBox(mw, title, text, walk.MsgBoxIconInformation) }
func warn(text string) { walk.MsgBox(mw, title, text, walk.MsgBoxIconWarning) }
func yes(text string) bool {
	return walk.MsgBox(mw, title, text, walk.MsgBoxYesNo|walk.MsgBoxIconWarning|walk.MsgBoxDefButton2) == win.IDYES
}
func open(path string) {
	if !win.ShellExecute(mw.Handle(), nil, windows.StringToUTF16Ptr(path), nil, nil, win.SW_SHOWNORMAL) {
		warn("无法打开 " + path)
	}
}
func command(action string, args ...string) ([]byte, error) {
	argv := append([]string{filepath.Join(cache, "app", "scripts", "portable.js"), action}, args...)
	c := exec.Command(filepath.Join(cache, "runtime", "node.exe"), argv...)
	c.Dir = home
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	c.Env = append(os.Environ(), "PRP_EXE="+exe, "NODE_OPTIONS=", "NODE_PATH=", "NODE_NO_WARNINGS=1")
	if action == "restore" || action == "resume" {
		c.Env = append(c.Env, "PRP_CONFIRM=yes")
	}
	b, e := c.CombinedOutput()
	if e != nil && len(b) > 0 {
		return nil, errors.New(strings.TrimSpace(string(b)))
	}
	return b, e
}
func query() (snapshot, error) {
	b, e := command("status")
	if e != nil {
		return snapshot{}, e
	}
	return decode(b)
}
func loginStartup() bool {
	key, e := registry.OpenKey(registry.CURRENT_USER, startKey, registry.QUERY_VALUE)
	if e != nil {
		return false
	}
	defer key.Close()
	v, _, _ := key.GetStringValue(entry)
	return strings.EqualFold(v, `"`+exe+`" --auto`)
}
func setStartup(enabled bool) error {
	k, _, e := registry.CreateKey(registry.CURRENT_USER, startKey, registry.SET_VALUE)
	if e != nil {
		return e
	}
	defer k.Close()
	if enabled {
		return k.SetStringValue(entry, `"`+exe+`" --auto`)
	}
	e = k.DeleteValue(entry)
	if errors.Is(e, registry.ErrNotExist) {
		return nil
	}
	return e
}
func auth(change bool) bool {
	if asking {
		return false
	}
	asking = true
	defer func() { asking = false }()
	initial := !exist(passwordFile())
	var d *walk.Dialog
	var old, a, b *walk.LineEdit
	var ok, cancel *walk.PushButton
	approved := false
	head := "解锁管理控制台"
	var fields []Widget
	if !initial {
		fields = append(fields, Label{Text: "控制台密码"}, LineEdit{AssignTo: &old, PasswordMode: true, MaxLength: 128})
	}
	if initial || change {
		head = "设置控制台密码"
		fields = append(fields, Label{Text: "独立于网站 root 密码，请妥善保管。", TextColor: muted}, Label{Text: "新密码（至少 10 位）"}, LineEdit{AssignTo: &a, PasswordMode: true, MaxLength: 128}, Label{Text: "确认新密码"}, LineEdit{AssignTo: &b, PasswordMode: true, MaxLength: 128})
	}
	submit := func() {
		fail := func(s string) { walk.MsgBox(d, head, s, walk.MsgBoxIconWarning) }
		if !initial && !matches(old.Text()) {
			fail("控制台密码不正确")
			return
		}
		if initial || change {
			if len([]rune(strings.TrimSpace(a.Text()))) < 10 || a.Text() != b.Text() {
				fail("请检查密码长度和两次输入是否一致")
				return
			}
			if err := savePassword(a.Text()); err != nil {
				fail(err.Error())
				return
			}
		}
		approved = true
		d.Accept()
	}
	fields = append(fields, Composite{Layout: HBox{MarginsZero: true}, Children: []Widget{HSpacer{}, PushButton{AssignTo: &cancel, Text: "取消", OnClicked: func() { d.Cancel() }}, PushButton{AssignTo: &ok, Text: "确定", OnClicked: submit}}})
	_, err := (Dialog{AssignTo: &d, Title: head, MinSize: Size{Width: 365}, FixedSize: true, Font: Font{Family: "Microsoft YaHei UI", PointSize: 10}, Layout: VBox{Margins: Margins{Left: 18, Top: 16, Right: 18, Bottom: 16}}, DefaultButton: &ok, CancelButton: &cancel, Children: fields}).Run(mw)
	if err != nil {
		warn(err.Error())
	}
	return approved
}
func show() {
	if locked && !auth(false) {
		return
	}
	locked = false
	mw.Show()
	win.ShowWindow(mw.Handle(), win.SW_RESTORE)
	win.SetForegroundWindow(mw.Handle())
}
func hide() {
	if busy || asking {
		return
	}
	locked = true
	mw.Hide()
}
func refresh(s snapshot, reset bool) {
	prev := current
	current = s
	txt := "服务已停止"
	color := muted
	if s.Running {
		dur := time.Since(time.UnixMilli(int64(s.Started)))
		txt = fmt.Sprintf("服务运行中   ·   %d 小时 %02d 分钟", int(dur.Hours()), int(dur.Minutes())%60)
		color = walk.RGB(0, 132, 97)
	} else if s.Paused {
		txt = "旧机已停用"
	} else if s.Incoming {
		txt = "等待恢复迁移数据"
	}
	localURL.SetText("本机地址    " + s.url("127.0.0.1"))
	state.SetText(txt)
	state.SetTextColor(color)
	if s.Crash > prev.Crash && !first {
		tray.ShowWarning(title, "服务异常退出，正在尝试重启。请检查运行日志。")
	}
	if !first && prev.Running && !s.Running && !reset {
		tray.ShowWarning(title, "服务已停止，请检查运行日志。")
	}
	if reset || first {
		port.SetText(strconv.Itoa(s.Port))
		daily.SetChecked(s.Daily)
		draw.SetChecked(s.Draw)
		auto.SetChecked(loginStartup())
	}
	urls := []string{}
	for _, ip := range s.Addresses {
		urls = append(urls, s.url(ip))
	}
	if len(urls) == 0 {
		urls = append(urls, "未检测到可用内网地址")
	}
	if reset || first || strings.Join(prev.Addresses, ",") != strings.Join(s.Addresses, ",") || prev.Port != s.Port {
		lan.SetModel(urls)
		lan.SetCurrentIndex(0)
	}
	first = false
	for _, w := range []walk.Widget{port, daily, draw, applyBtn} {
		w.SetEnabled(!s.Running)
	}
	if s.Paused {
		moveBtn.SetText("解除停用")
	} else {
		moveBtn.SetText("一键迁移")
	}
	moveBtn.SetEnabled(!s.Incoming)
	startBtn.SetEnabled(!s.Running && !s.Paused && !s.Incoming)
	stopBtn.SetEnabled(s.Running)
	stats.SetText(fmt.Sprintf("在库专家  %d 人      抽取记录  %d 条", s.People, s.Records))
	t := "暂无备份"
	if s.Last > 0 {
		t = time.UnixMilli(int64(s.Last)).Format("2006-01-02 15:04:05")
	}
	last.SetText("最近备份    " + t)
	gb := s.Free / (1 << 30)
	space.SetText(fmt.Sprintf("可用磁盘空间  %.1f GB", gb))
	if gb < 2 {
		space.SetTextColor(walk.RGB(194, 80, 10))
		if !low {
			tray.ShowWarning(title, "剩余空间低于 2 GB，请及时归档备份并清理磁盘。")
		}
	} else {
		space.SetTextColor(muted)
	}
	low = gb < 2
	if reset && s.Initial {
		note.SetText("首次登录请用 root，初始密码在数据目录的 root-initial.txt。")
	}
}
func perform(action string, args ...string) {
	if busy || locked {
		return
	}
	busy = true
	mw.SetEnabled(false)
	note.SetText("正在处理，请稍候…")
	go func() {
		out, e := command(action, args...)
		s, err := query()
		mw.Synchronize(func() {
			busy = false
			mw.SetEnabled(true)
			note.SetText("操作完成")
			if err == nil {
				refresh(s, true)
			} else if e == nil {
				e = err
			}
			if e != nil {
				note.SetText("操作未完成，请检查运行日志。")
				warn(e.Error())
				return
			}
			switch action {
			case "backup":
				msg(strings.TrimSpace(string(out)))
			case "migrate":
				msg(strings.TrimSpace(string(out)))
				open(filepath.Join(home, "exports"))
			case "restore":
				msg("数据已恢复并校验，原有用户需重新登录。")
			}
		})
	}()
}
func save() {
	n, e := strconv.Atoi(port.Text())
	if e != nil || n < 1 || n > 65535 {
		warn("请输入有效端口")
		return
	}
	cfg, _ := json.Marshal(map[string]any{"port": n, "daily": daily.Checked(), "draw": draw.Checked()})
	perform("configure", string(cfg))
}
func restore() {
	path := filepath.Join(home, "incoming", "transfer.prp")
	if !current.Incoming {
		dlg := walk.FileDialog{Title: "选择可信的备份文件", Filter: "平台备份 (*.prp)|*.prp", InitialDirPath: filepath.Join(home, "backups")}
		if ok, e := dlg.ShowOpen(mw); e != nil || !ok {
			return
		}
		path = dlg.FilePath
	}
	if yes("确定恢复以下备份？\n" + path + "\n\n现有库会先备份并保留。切换后只包含该备份时间点的数据，当前会话将退出。") {
		perform("restore", path)
	}
}
func update() {
	dlg := walk.FileDialog{Title: "选择离线新版 EXE 检查版本", Filter: "平台程序 (*.exe)|*.exe"}
	if ok, e := dlg.ShowOpen(mw); e != nil || !ok {
		return
	}
	text, e := checkUpdate(dlg.FilePath)
	if e != nil {
		warn(e.Error())
		return
	}
	msg(text)
}
func exit() {
	if locked {
		show()
		return
	}
	if busy || !yes("退出控制台并停止网站？所有用户将暂时无法访问。") {
		return
	}
	busy = true
	mw.SetEnabled(false)
	note.SetText("正在停止服务…")
	go func() {
		_, e := command("stop")
		mw.Synchronize(func() {
			if e != nil {
				busy = false
				mw.SetEnabled(true)
				warn(e.Error())
				return
			}
			exiting = true
			walk.App().Exit(0)
		})
	}()
}
func row(w ...Widget) Composite {
	return Composite{Layout: HBox{MarginsZero: true, Spacing: 9}, Children: w}
}
func btn(t string, f func()) PushButton {
	return PushButton{Text: t, MinSize: Size{Height: 30}, OnClicked: f}
}
func panel(head string, w ...Widget) GroupBox {
	return GroupBox{Title: head, Layout: VBox{Spacing: 9, Margins: Margins{Left: 14, Top: 10, Right: 14, Bottom: 12}}, Children: w}
}
func window(icon *walk.Icon) error {
	move := btn("一键迁移", func() {
		if current.Paused {
			if yes("确认新机尚未投入使用且其他副本已停止？解除停用后旧机将重新启动。") {
				perform("resume")
			}
			return
		}
		if yes("即将停止服务，生成包含业务数据和程序的迁移目录，并停用本机。确认继续？") {
			perform("migrate")
		}
	})
	move.AssignTo = &moveBtn
	start := btn("启动服务", func() { perform("start") })
	start.AssignTo = &startBtn
	stop := btn("停止服务", func() {
		if yes("停止网站服务？当前访问将中断。") {
			perform("stop")
		}
	})
	stop.AssignTo = &stopBtn
	apply := btn("保存设置", save)
	apply.AssignTo = &applyBtn
	return (MainWindow{AssignTo: &mw, Title: title + "  ·  控制台", Icon: icon, Visible: false, Size: Size{Width: 708, Height: 610}, MinSize: Size{Width: 660, Height: 560}, Font: Font{Family: "Microsoft YaHei UI", PointSize: 10},
		Layout: VBox{Margins: Margins{Left: 20, Top: 15, Right: 20, Bottom: 14}, Spacing: 11}, Children: []Widget{
			row(Label{Text: title, TextColor: accent, Font: Font{Family: "Microsoft YaHei UI", PointSize: 16, Bold: true}}, HSpacer{}, Label{Text: "V" + version, TextColor: muted}),
			panel("网站服务",
				row(Label{AssignTo: &state, Text: "正在获取服务状态…", Font: Font{Family: "Microsoft YaHei UI", PointSize: 11, Bold: true}}, HSpacer{}, Label{AssignTo: &space, TextColor: muted}),
				Label{AssignTo: &localURL, TextColor: muted}, row(Label{Text: "内网地址"}, ComboBox{AssignTo: &lan, StretchFactor: 2, MinSize: Size{Width: 260}}, btn("复制地址", func() {
					if len(current.Addresses) > 0 {
						walk.Clipboard().SetText(lan.Text())
						note.SetText("地址已复制")
					}
				})),
				row(start, stop, btn("打开本机网站", func() {
					if current.Running {
						open(current.url("127.0.0.1"))
					} else {
						warn("请先启动网站服务")
					}
				}))),
			panel("业务数据", row(Label{AssignTo: &stats}, HSpacer{}, Label{AssignTo: &last, TextColor: muted}),
				row(btn("立即备份", func() { perform("backup") }), btn("恢复数据", restore), move, btn("打开数据目录", func() { open(filepath.Join(home, "data", "live")) }))),
			panel("服务设置    ·    修改端口和备份策略前请先停止服务",
				row(Label{Text: "端口"}, LineEdit{AssignTo: &port, MaxLength: 5, MaxSize: Size{Width: 75}}, CheckBox{AssignTo: &daily, Text: "每日备份"}, CheckBox{AssignTo: &draw, Text: "抽取后备份"}, HSpacer{}, apply),
				row(CheckBox{AssignTo: &auto, Text: "登录 Windows 后自动启动", OnClicked: func() {
					if e := setStartup(auto.Checked()); e != nil {
						warn(e.Error())
						auto.SetChecked(loginStartup())
					}
				}}, HSpacer{}, btn("更改控制台密码", func() {
					if auth(true) {
						msg("密码已修改")
					}
				}))),
			row(btn("运行日志", func() { open(filepath.Join(home, "logs")) }), btn("检查升级", update), btn("使用说明", func() { open(filepath.Join(cache, "使用说明.txt")) }), HSpacer{}, btn("锁定到托盘", hide), btn("退出并停服", exit)),
			Label{AssignTo: &note, Text: "关闭窗口将锁定到托盘，网站继续运行。", TextColor: muted},
		}}).Create()
}
func run() error {
	var e error
	exe, e = os.Executable()
	if e != nil {
		return e
	}
	home = filepath.Dir(exe)
	if e = os.Chdir(home); e != nil {
		return e
	}
	name := fmt.Sprintf("Local\\PRP-%x", sha256.Sum256([]byte(strings.ToLower(home))))
	mutex, e := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(name))
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	if e == windows.ERROR_ALREADY_EXISTS {
		return errors.New("控制台已启动，请从系统托盘打开。")
	}
	if e != nil {
		return e
	}
	if e = install(); e != nil {
		return e
	}
	icon, e := walk.NewIconFromFile(filepath.Join(cache, "app.ico"))
	if e != nil {
		return e
	}
	if e = window(icon); e != nil {
		return e
	}
	defer mw.Dispose()
	tray, e = walk.NewNotifyIcon(mw)
	if e != nil {
		return e
	}
	defer tray.Dispose()
	if e = tray.SetIcon(icon); e != nil {
		return e
	}
	tray.SetToolTip(title + " · 单击打开")
	tray.MouseDown().Attach(func(x, y int, b walk.MouseButton) {
		if b == walk.LeftButton {
			show()
		}
	})
	for _, item := range []struct {
		name   string
		action func()
	}{{"打开控制台", show}, {"退出并停服", exit}} {
		a := walk.NewAction()
		a.SetText(item.name)
		a.Triggered().Attach(item.action)
		tray.ContextMenu().Actions().Add(a)
	}
	if e = tray.SetVisible(true); e != nil {
		return e
	}
	mw.Closing().Attach(func(cancel *bool, reason walk.CloseReason) {
		if !exiting {
			*cancel = true
			hide()
		}
	})
	automatic := len(os.Args) > 1 && os.Args[1] == "--auto" && exist(passwordFile())
	locked = true
	if !automatic {
		show()
		if locked {
			return nil
		}
	}
	first = true
	s, e := query()
	if e != nil {
		return e
	}
	if !s.Running && !s.Paused && !s.Incoming {
		_, err := command("start")
		if err != nil {
			if automatic {
				tray.ShowError(title, err.Error())
			} else {
				warn(err.Error())
			}
		}
		s, e = query()
		if e != nil {
			return e
		}
	}
	refresh(s, true)
	if s.Incoming && !automatic {
		restore()
	}
	go func() {
		for range time.Tick(6 * time.Second) {
			latest, err := query()
			mw.Synchronize(func() {
				if !busy && err != nil {
					note.SetText("状态读取异常，请检查运行日志。")
				}
				if !busy && err == nil {
					refresh(latest, false)
				}
			})
		}
	}()
	mw.Run()
	return nil
}
func main() {
	runtime.LockOSThread()
	if err := run(); err != nil {
		walk.MsgBox(nil, title, err.Error(), walk.MsgBoxIconError)
	}
}

"""活体演算纸：独立桌面窗口 App 启动器与局域网 iPhone 直连服务"""
import http.server
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import webbrowser


def find_free_port(start=18820, end=18899):
    for port in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(('127.0.0.1', port)) != 0:
                return port
    return 0


VIRTUAL_ADAPTER_KEYWORDS = (
    'clash', 'mihomo', 'meta', 'wintun', 'tun', 'tap', 'vpn',
    'vmware', 'virtualbox', 'vbox', 'hyper-v', 'vethernet', 'wsl',
    'loopback', 'tailscale', 'zerotier', 'docker', 'bluetooth', '蓝牙',
)

PREFERRED_ADAPTER_KEYWORDS = ('wlan', 'wi-fi', 'wifi', '无线', 'ethernet', '以太网')


def is_usable_lan_ip(ip_str):
    try:
        ip = ipaddress.IPv4Address(ip_str)
    except ValueError:
        return False
    if ip.is_loopback or ip.is_link_local or ip.is_multicast:
        return False
    # 剔除 RFC 2544 基准测试段 (198.18.0.0/15)，常被代理软件 TUN 模式占用
    if ip in ipaddress.IPv4Network('198.18.0.0/15'):
        return False
    return ip.is_private


def detect_lan_ip():
    """精准探测本机真实 Wi-Fi/以太网局域网 IPv4，自动跳过代理 TUN (198.18.x) 与虚拟网卡"""
    candidates = []

    # 1. Windows 下解析 ipconfig，按物理网卡优先级打分
    if os.name == 'nt':
        try:
            out = subprocess.check_output(['ipconfig'], stderr=subprocess.DEVNULL)
            text = out.decode('gbk', errors='ignore')
            adapter = ''
            for raw in text.splitlines():
                line = raw.rstrip()
                if line and not line[0].isspace() and line.endswith(':'):
                    adapter = line[:-1].strip()
                    continue
                if 'IPv4' in line and ':' in line:
                    m = re.search(r'(\d+\.\d+\.\d+\.\d+)', line.split(':', 1)[1])
                    if m:
                        ip_str = m.group(1)
                        if not is_usable_lan_ip(ip_str):
                            continue
                        lo_name = adapter.lower()
                        if any(k in lo_name for k in VIRTUAL_ADAPTER_KEYWORDS):
                            continue
                        score = 0
                        if any(k in lo_name for k in PREFERRED_ADAPTER_KEYWORDS):
                            score += 20
                        if ip_str.startswith('192.168.'):
                            score += 10
                        elif ip_str.startswith('10.'):
                            score += 6
                        elif ip_str.startswith('172.'):
                            score += 2
                        candidates.append((score, ip_str))
        except Exception:
            pass

    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        return candidates[0][1]

    # 2. 跨平台兜底：检查主机所有私有 IPv4（排除 198.18.x）
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip_str = info[4][0]
            if is_usable_lan_ip(ip_str):
                return ip_str
    except OSError:
        pass

    # 3. 最终兜底：默认路由探测
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('8.8.8.8', 80))
            ip_str = s.getsockname()[0]
            if is_usable_lan_ip(ip_str):
                return ip_str
    except OSError:
        pass
    return '127.0.0.1'


def find_app_browser():
    """查找本机 Edge 或 Chrome，用于无地址栏独立桌面 App 窗口启动"""
    candidates = [
        r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    return shutil.which('msedge') or shutil.which('chrome')


def launch_desktop_window(url, app_mode=True):
    if app_mode:
        browser = find_app_browser()
        if browser:
            try:
                subprocess.Popen(
                    [browser, f'--app={url}', '--window-size=1280,840'],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                pass
    webbrowser.open(url)


def make_handler(lan_ip, port):
    class AppRequestHandler(http.server.SimpleHTTPRequestHandler):
        def end_headers(self):
            # 防止开发/更新时旧缓存影响移动端体验
            self.send_header('Cache-Control', 'no-cache')
            super().end_headers()

        def do_GET(self):
            if self.path.split('?')[0] == '/api/lan-info':
                payload = json.dumps({
                    'ip': lan_ip,
                    'port': port,
                    'localUrl': f'http://127.0.0.1:{port}/index.html',
                    'lanUrl': f'http://{lan_ip}:{port}/index.html' if lan_ip != '127.0.0.1' else '',
                }).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            super().do_GET()

        def log_message(self, format, *args):
            # 保持控制台清爽，不刷屏静态资源日志
            return

    return AppRequestHandler


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(base_dir)
    app_mode = '--browser' not in sys.argv
    no_open = '--no-open' in sys.argv
    port = 0
    if '--port' in sys.argv:
        idx = sys.argv.index('--port')
        if idx + 1 < len(sys.argv):
            port = int(sys.argv[idx + 1])
    if not port:
        port = find_free_port()
    lan_ip = detect_lan_ip()
    handler = make_handler(lan_ip, port)
    httpd = http.server.ThreadingHTTPServer(('0.0.0.0', port), handler)

    local_url = f'http://127.0.0.1:{port}/index.html'
    lan_url = f'http://{lan_ip}:{port}/index.html'

    print('=' * 56)
    print('  活体演算纸：桌面 App 与手机直连服务已启动')
    print(f'  电脑桌面地址：{local_url}')
    if lan_ip != '127.0.0.1':
        print(f'  iPhone 同 Wi-Fi 直连地址：{lan_url}')
        print('  提示：点击 App 顶栏「手机连入」可直接用 iPhone 扫码打开。')
    print('  保持本窗口运行即可持续使用；按 Ctrl+C 可关闭服务。')
    print('=' * 56)

    if not no_open:
        threading.Timer(0.5, lambda: launch_desktop_window(local_url, app_mode=app_mode)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()

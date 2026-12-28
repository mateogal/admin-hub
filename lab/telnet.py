# Telnet de prueba. 23: el servidor clásico de Linux. 2323: un switch que pide "Username:". 2324: otro que pide solo la clave.
import socket, socketserver, subprocess, threading

class Linux(socketserver.BaseRequestHandler):
    def handle(self):
        subprocess.run(['/usr/sbin/telnetd'], stdin=self.request, stdout=self.request, stderr=subprocess.DEVNULL)

class Switch(socketserver.StreamRequestHandler):
    def note(self, text):
        with open('/tmp/switch.log', 'a') as f: f.write(f'{self.server.server_address[1]} {text}\n')
    def ask(self, prompt, wait=None):
        self.wfile.write(prompt.encode()); self.request.settimeout(wait)
        line = b''
        while not line.endswith((b'\r', b'\n')):
            c = self.rfile.read(1)
            if not c: raise EOFError
            if c == b'\xff':                       # órdenes del protocolo: tres bytes, o hasta el final si es una negociación
                if self.rfile.read(1) == b'\xfa':
                    while self.rfile.read(1) != b'\xf0': pass
                else: self.rfile.read(1)
                continue
            if c not in b'\0\n' or line: line += c
        return line.strip(b'\r\n\0').decode()
    def handle(self):
        try:
            self.wfile.write(b'\xff\xfb\x01\xff\xfb\x03\r\nUser Access Verification\r\n\r\n')
            user = self.ask('Username: ') if self.server.server_address[1] == 2323 else ''
            good = self.ask('Password: ') == 'clave del switch'
            self.note(f'entra {user} {good}')
            if not good: return
            self.wfile.write(b'\r\nLast login: ayer\r\n')
            while True:
                cmd = self.ask('\r\nSwitch>')
                self.note(f'orden {cmd}')
                if cmd == 'exit': return
                if cmd == 'enable':
                    try: self.note(f'enable {self.ask("Password: ", 3)}')
                    except socket.timeout: self.note('enable nada'); return
        except (EOFError, OSError): pass

class Server(socketserver.ThreadingTCPServer): allow_reuse_address = daemon_threads = True
servers = [Server(('', 23), Linux), Server(('', 2323), Switch), Server(('', 2324), Switch)]
for s in servers[1:]: threading.Thread(target=s.serve_forever, daemon=True).start()
servers[0].serve_forever()

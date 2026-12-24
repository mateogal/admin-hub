# Admin Hub

Una web local para trabajar con todos tus clientes desde un solo lugar: conecta sus VPN, abre sus equipos por RDP, VNC, SSH o Telnet dentro del navegador y reúne su documentación.

- **Varias VPN a la vez**, incluso si dos clientes usan las mismas direcciones IP.
- **Todo en el navegador**: no hace falta instalar clientes de VPN ni de escritorio remoto.
- **SSH con aplicaciones gráficas** (X11).
- **Alta de clientes con un formulario** y tipos de VPN ampliables con plugins.
- **Datos cifrados** con una contraseña maestra.

## Requisitos

| | Mínimo |
|---|---|
| Docker | Docker Desktop (Windows) o Docker Engine con Compose v2 (Linux) |
| Arquitectura | x86-64 |
| Disco | Unos 3 GB para las imágenes |
| Navegador | Chrome, Edge o Firefox actualizados |

Probado en Windows 11 con Docker Desktop. En Linux usa los mismos contenedores, pero todavía no se probó en un equipo nativo. macOS no está probado.

## Instalación

### Windows 10 / 11

1. Instalá Docker Desktop y Git (en PowerShell):

   ```powershell
   winget install Docker.DockerDesktop
   winget install Git.Git
   ```

2. Reiniciá si lo pide, abrí **Docker Desktop** y esperá a que indique que está en marcha. Debe usar el motor **WSL 2** (es el predeterminado).
3. Abrí una PowerShell nueva y descargá el proyecto:

   ```powershell
   git clone https://github.com/TU-USUARIO/admin-hub.git
   cd admin-hub
   docker compose up -d --build
   ```

4. Abrí <http://localhost:8420>.

Para que arranque con Windows, activá *Start Docker Desktop when you sign in* en los ajustes de Docker Desktop.

### Linux

1. Instalá Git y Docker Engine con Compose siguiendo la [guía oficial de tu distribución](https://docs.docker.com/engine/install/).
2. Permití usar Docker sin `sudo` y volvé a iniciar sesión. Tené en cuenta que el grupo `docker` equivale a tener permisos de administrador:

   ```bash
   sudo usermod -aG docker "$USER"
   ```

3. Descargá e iniciá el proyecto:

   ```bash
   git clone https://github.com/TU-USUARIO/admin-hub.git
   cd admin-hub
   docker compose up -d --build
   ```

4. Abrí <http://localhost:8420>.

El Hub carga solo los módulos del kernel que necesitan las VPN. Si una VPN avisa que falta `ppp_async`, instalá los módulos adicionales del kernel de tu distribución (en Ubuntu, `linux-modules-extra-$(uname -r)`).

### Linux dentro de WSL

Con Docker Desktop, activá tu distribución en *Settings → Resources → WSL integration* y seguí el paso 3 de Linux desde su terminal. La web se abre igual desde Windows.

## Configuración

Es opcional. Copiá `.env.example` como `.env`, editalo y volvé a ejecutar `docker compose up -d`.

| Variable | Para qué | Por defecto |
|---|---|---|
| `HUB_PORT` | Puerto local de la web | `8420` |
| `DOCS_DIR` | Carpeta raíz de la documentación, por ejemplo `C:/Documentacion` o `/srv/documentacion` | `./documentos` |

### Documentación en una carpeta de red (SMB)

Creá `docker-compose.override.yml`. Este ejemplo todavía no se probó con un servidor real:

```yaml
services:
  hub:
    volumes: !override
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/data
      - ./drivers:/drivers:ro
      - documentos:/docs:ro
volumes:
  documentos:
    driver: local
    driver_opts:
      type: cifs
      device: "//servidor/documentos"
      o: "ro,username=${SMB_USER},password=${SMB_PASSWORD},vers=3.0"
```

`SMB_USER` y `SMB_PASSWORD` van en `.env`, en texto plano: usá una cuenta de solo lectura.

## Guía de uso

### Primer ingreso

Creá la contraseña maestra (10 caracteres o más). Cifra todos los datos y **no se puede recuperar**: guardala en un lugar seguro. El Hub la pide otra vez cada vez que se reinicia.

### Agregar un cliente

Tocá **Nuevo cliente** y completá:

1. **VPN**: elegí el tipo y sus datos. *Sin VPN* sirve para equipos accesibles directamente.
2. **Equipos**: tipo, nombre, IP y credenciales. Si dejás la contraseña vacía, se pregunta al abrir. **Duplicar** copia un equipo con sus credenciales.
3. **Abrir al entrar**: marcá los equipos que usás siempre.
4. **Documentación**: la subcarpeta del cliente dentro de `DOCS_DIR`.

La primera conexión con cada tipo de VPN tarda más, porque prepara su imagen.

### Trabajar

| Quiero… | Cómo |
|---|---|
| Buscar un cliente, equipo o IP | `Ctrl+K`, escribir y Enter |
| Conectar y abrir lo habitual | **Entrar**, o doble clic en el cliente |
| Abrir un equipo | Clic en el equipo; si hace falta, conecta la VPN |
| Trabajar con varios clientes | Cada sesión es una pestaña con el color de su cliente |
| Cerrar una pestaña | La `×` o clic con el botón central |
| Copiar y pegar | Portapapeles compartido (el navegador pide permiso). En terminales, `Ctrl+Shift+C` y `Ctrl+Shift+V` |
| Ver documentos | Clic en el archivo. PDF, imágenes y texto se ven en la web; el resto se descarga |

**Bloquear** cierra la sesión web, pero no desconecta las VPN.

### Aplicaciones gráficas por SSH

Abrí el equipo SSH y ejecutá la aplicación con `&` para seguir usando la terminal:

```bash
gedit /etc/hosts &
```

La ventana aparece sobre la terminal, en la misma pestaña. Se puede mover, cambiar de tamaño y maximizar. Al cerrar la pestaña se cierran también sus aplicaciones.

El servidor remoto necesita `X11Forwarding yes` en `/etc/ssh/sshd_config` y el programa `xauth` (`apt install xauth` o `dnf install xorg-x11-xauth`). Si `echo $DISPLAY` no muestra nada, falta alguno de los dos. La terminal funciona igual.

En routers, switches o equipos muy antiguos, desmarcá **Permitir aplicaciones gráficas (X11)** en el equipo para usar la terminal clásica.

### Doble factor

En Fortinet SSL, marcá **Pide código de doble factor**. El código se pide en cada conexión y no se guarda.

## Mantenimiento

| Tarea | Comando |
|---|---|
| Actualizar | `git pull` y después `docker compose up -d --build` |
| Ver el registro del Hub | `docker compose logs -f` |
| Detener el Hub | `docker compose down` (desconectá antes las VPN desde la web) |

**Copia de seguridad**: guardá la carpeta `data`. Para mudarte de equipo, copiala dentro del proyecto nuevo y usá la misma contraseña maestra.

## Problemas frecuentes

| Síntoma | Qué revisar |
|---|---|
| "El Hub no responde" | Que Docker esté encendido y `docker compose ps` muestre `healthy` |
| El puerto 8420 está ocupado | Cambiá `HUB_PORT` en `.env` |
| La VPN no conecta | **Ver registro** en la ficha del cliente |
| Fortinet rechaza el certificado | El registro muestra su huella. Verificala con el cliente antes de cargarla en *Más opciones de VPN* |
| RDP escribe símbolos equivocados | *Opciones de RDP → Teclado*: debe coincidir con el del servidor |
| En Linux con xrdp el teclado falla después de `@` | Es un problema de xrdp con AltGr. Usá SSH o VNC, o probá otro teclado |

## Seguridad

- El Hub controla Docker, lo que equivale a ser administrador del equipo. Solo escucha en `127.0.0.1`: **no lo publiques en la red**.
- Credenciales, clientes y notas se guardan cifrados en `data/vault.json`. Esa carpeta, `documentos` y `.env` están excluidos de Git.
- SSH acepta la huella de cada servidor sin verificarla contra conexiones anteriores.

## Desarrollo

- [Arquitectura](docs/arquitectura.md)
- [Crear un plugin de VPN](docs/plugins-vpn.md)
- [Estado y pendientes](docs/estado.md)
- [Contexto para Claude Code](CLAUDE.md)

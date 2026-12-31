# Admin Hub

Una web local para trabajar con todos tus clientes desde un solo lugar: conecta sus VPN, abre sus equipos por RDP, VNC, SSH o Telnet dentro del navegador y reúne su documentación.

- **Varias VPN a la vez**, incluso si dos clientes usan las mismas direcciones IP: Fortinet (IPsec y SSL), OpenVPN, WireGuard y L2TP/IPsec.
- **Todo en el navegador**: no hace falta instalar clientes de VPN ni de escritorio remoto.
- **O con tus programas**: Escritorio remoto, visor VNC y terminal, a través de la misma VPN.
- **Documentos en su lugar**: se abre siempre el archivo original, sin descargar copias.
- **SSH con aplicaciones gráficas** (X11).
- **Alta de clientes con un formulario** y tipos de VPN ampliables con plugins.
- **Claves cifradas** e inicio de sesión automático, con claves SSH que se crean e instalan solas.

## Requisitos

| | Mínimo |
|---|---|
| Docker | Docker Desktop (Windows) o Docker Engine con Compose v2 (Linux) |
| Arquitectura | x86-64 |
| Disco | Unos 3 GB para las imágenes |
| Navegador | Chrome, Edge o Firefox actualizados |

Probado en Windows 11 con Docker Desktop. En Linux usa los mismos contenedores, pero todavía no se probó en un equipo nativo. macOS no está probado.

## Instalación

El instalador revisa el equipo, instala Git y Docker si faltan, descarga la última versión publicada, la pone en marcha, instala el asistente y deja un acceso directo. Antes de instalar programas pregunta. Si pide reiniciar o algo se corta, ejecutalo otra vez: sigue donde quedó y no borra datos.

Bajá el de tu sistema, de la [última versión](https://github.com/mateogal/admin-hub/releases/latest): [`instalar.cmd`](https://github.com/mateogal/admin-hub/releases/latest/download/instalar.cmd) para Windows o [`instalar.sh`](https://github.com/mateogal/admin-hub/releases/latest/download/instalar.sh) para Linux. El resto lo descarga solo y no hace falta una cuenta de GitHub.

### Windows 10 / 11

Doble clic en **`instalar.cmd`**. Si Windows muestra "protegió su PC", es porque el archivo no está firmado: *Más información → Ejecutar de todas formas*.

Queda en `%USERPROFILE%\AdminHub`, salvo que lo ejecutes desde una copia del proyecto. Para que arranque con Windows, activá *Start Docker Desktop when you sign in* en los ajustes de Docker Desktop.

### Linux

```bash
bash instalar.sh
```

Queda en `~/admin-hub`, salvo que lo ejecutes desde una copia del proyecto. Agrega tu usuario al grupo `docker`, que equivale a tener permisos de administrador; te lo pregunta antes.

El Hub carga solo los módulos del kernel que necesitan las VPN. Si una VPN avisa que falta `ppp_async`, instalá los módulos adicionales del kernel de tu distribución (en Ubuntu, `linux-modules-extra-$(uname -r)`).

En WSL con Docker Desktop, activá antes tu distribución en *Settings → Resources → WSL integration*. La web se abre igual desde Windows.

### A mano

Con Git y Docker instalados:

```bash
git clone https://github.com/mateogal/admin-hub.git
cd admin-hub
docker compose up -d --build
```

Abrí <http://localhost:8420> e instalá el asistente como se explica abajo. Así queda lo último de `main`, aunque todavía no se haya publicado.

### Cada PC es independiente

Clientes, equipos, claves y notas se guardan cifrados en la carpeta `data` de ese PC. Git la ignora, así que no viaja al repositorio ni a otras instalaciones, y cada persona crea su propia contraseña maestra. Las actualizaciones traen código, nunca datos. Lo único compartido puede ser una carpeta de documentos, si dos personas eligen la misma ubicación de red.

### Asistente para programas y documentos

Un navegador no puede abrir programas del PC. El instalador ya incluye el asistente, que sirve para ver tus carpetas, abrir los documentos originales y los equipos con programas del PC. Si instalaste a mano, ejecutalo una sola vez, desde la carpeta del proyecto y sin permisos de administrador.

Windows:

```powershell
powershell -ExecutionPolicy Bypass -File asistente\instalar.ps1
```

Linux (necesita `curl` y `xdg-utils`):

```bash
bash asistente/instalar.sh
```

La primera vez, el navegador pregunta si puede abrir el asistente: aceptá y marcá *Permitir siempre*. Si movés la carpeta del proyecto, instalalo de nuevo. Para quitarlo, agregá `-Desinstalar` (Windows) o `--desinstalar` (Linux).

| | Windows | Linux |
|---|---|---|
| RDP | Escritorio remoto, ya incluido | Remmina o FreeRDP |
| VNC | TightVNC, TigerVNC, RealVNC o UltraVNC | TigerVNC o Remmina |
| SSH y Telnet | Windows Terminal o consola | Tu terminal |

## Configuración

Es opcional. Copiá `.env.example` como `.env`, editalo y volvé a ejecutar `docker compose up -d`.

| Variable | Para qué | Por defecto |
|---|---|---|
| `HUB_PORT` | Puerto local de la web | `8420` |
| `NATIVE_PORTS` | Puertos locales para programas externos | `8430-8449` |
| `VNC_VIEWER` | Ruta del visor VNC, si el asistente no lo encuentra | |

## Guía de uso

### Primer ingreso

Creá la contraseña maestra (10 caracteres o más). Cifra todos los datos y **no se puede recuperar**: guardala en un lugar seguro. El Hub la pide otra vez cada vez que se reinicia. Si venís de otro PC, tocá **Ya tengo una copia de seguridad**.

### Agregar un cliente

Tocá **Nuevo cliente** y completá:

1. **VPN**: elegí el tipo y sus datos. *Sin VPN* sirve para equipos accesibles directamente.
2. **Equipos**: con el cliente guardado, tocá **Agregar equipo** y completá tipo, nombre, IP y credenciales. Si dejás la contraseña vacía, se pregunta al abrir. En `⋯` de cada equipo están **Editar** y **Duplicar**, que copia sin las claves guardadas.
3. **Abrir al entrar**: marcá los equipos que usás siempre.
4. **Documentación**: **Elegir carpeta** explora tus discos, unidades de red y el escritorio. También podés pegar una ruta como `\\servidor\clientes\Empresa`. Queda guardada, y el próximo cliente empieza a buscar en el mismo lugar.

La primera conexión con cada tipo de VPN tarda más, porque prepara su imagen.

### Trabajar

| Quiero… | Cómo |
|---|---|
| Buscar un cliente, equipo o IP | `Ctrl+K` fuera de una sesión y escribir. Enter abre el equipo o muestra el cliente; con las flechas elegís otro |
| Volver a lo último que usaste | **Inicio**, arriba de la lista: lo que está conectado y tus últimos equipos, a un clic |
| Conectar y abrir lo habitual | **Entrar**, o doble clic en el cliente |
| Abrir un equipo en la web | Clic en el equipo; si hace falta, conecta la VPN |
| Ver si un equipo está disponible | Luz verde que late: disponible. Roja: no, con el motivo debajo. Se actualiza cada 30 segundos |
| Ordenar la vista | Los equipos van en carpetas por tipo. Clic en una para plegarla; queda así la próxima vez |
| Armar tus propias carpetas | **Nueva carpeta** y elegir los equipos, o arrastrar un equipo a otra carpeta. El lápiz cambia el nombre, los equipos o la deshace, sin borrar equipos |
| Abrirlo con un programa del PC | El ícono de la flecha, al lado del equipo, o `⋯` → **Abrir con…** |
| Usarlo desde MobaXterm, WinSCP, etc. | `⋯` → **Usar en otro programa**: da una dirección `127.0.0.1:puerto` |
| Entrar a un router, FortiGate u otra página | Equipo de tipo **Web**, o **Navegador** y escribir la IP |
| Repetir un comando en SSH o Telnet | **Comandos**, arriba a la derecha de la sesión |
| Saber cuándo entraste y cuánto tiempo | **Historial**, en la ficha del cliente |
| Ver a qué le dedicás el tiempo | **Inicio** → **Tu actividad**: por día, por cliente y por equipo |
| Guardar datos generales | Pestaña **Notas**: se guarda sola y tiene buscador |
| Ver una sesión en pantalla completa | El último botón, arriba a la derecha de la sesión |
| Ver dos sesiones a la par | El botón de las dos columnas, arriba a la derecha. También sirve con un documento. El teclado va a la que tiene la línea de color arriba |
| Abrir otra consola del mismo equipo | **Otra sesión**, arriba a la derecha de la consola |
| Cambiar la letra de la consola | **A−** y **A+**. Vale para todas las consolas y se recuerda |
| Enviar `Ctrl+Alt+Supr` | El botón, arriba a la derecha en Escritorio remoto y VNC |
| Pasar archivos por SSH o RDP | Arrastralos sobre la sesión, o **Archivos**, arriba a la derecha |
| Trabajar con varios clientes | Las pestañas van juntas por cliente, con su nombre y color. Clic en el nombre para ver su ficha |
| Plegar las pestañas de un cliente | La flecha al lado de su nombre. Queda a la vista solo la que estás usando y el número dice cuántas hay plegadas |
| Ordenar las pestañas | Arrastralas. Si la soltás sobre otro cliente, se mueven todas las del grupo |
| Ver si una sesión se cortó | Su pestaña muestra un signo de exclamación rojo. Mientras se abre o se reconecta, un indicador que gira |
| Cerrar una pestaña | La `×` o clic con el botón central |
| Copiar y pegar | Portapapeles compartido (el navegador pide permiso). En terminales, `Ctrl+Shift+C` y `Ctrl+Shift+V` |
| Abrir un documento | Clic en el archivo: abre el original con su programa |
| Tener a mano un archivo o carpeta | La estrella lo deja en favoritos, arriba de la documentación. Guarda la ubicación, no una copia |
| Mirarlo sin salir de la web | **Vista rápida** (PDF, imágenes y texto) |
| Ir a la carpeta | **Abrir en el PC** |
| Elegir otra carpeta | **Cambiar carpeta**, en la ficha del cliente |
| Usar tema claro u oscuro | **Ajustes** → **Tema**. Sin elegir, es el de tu sistema |

**Bloquear** cierra la sesión web, pero no desconecta las VPN.

Tras 30 minutos sin uso, el Hub se bloquea solo. En ese caso las sesiones abiertas siguen detrás, sin aceptar teclado ni mouse, y al ingresar la contraseña seguís donde estabas. El tiempo se cambia en **Ajustes**. No cuenta lo que hagas en otros programas del PC.

### Atajos de teclado y pantalla completa

En una sesión, el teclado va al equipo remoto, incluido `Ctrl+K`. Algunas teclas se las quedan el navegador o Windows, como `Ctrl+W`, `Ctrl+T`, `Alt+Tab` y la tecla Windows. En **pantalla completa**, con Edge o Chrome, también van al equipo.

- Para salir, mantené `Esc` un par de segundos. Si lo tocás una vez, va al equipo. En Firefox alcanza con tocarlo.
- Para cambiar de pestaña sin salir, llevá el mouse a la marca de arriba, al centro.
- Si cerrás la pestaña del navegador con sesiones abiertas, por ejemplo con `Ctrl+W`, primero te pregunta.

### Si se corta una VPN

El Hub la vuelve a conectar solo y después abre de nuevo las sesiones que tenías en pestañas. Escritorio remoto suele seguir donde estaba; en SSH empieza una terminal nueva. **Reintentar ahora** no espera al próximo intento y **Cancelar** los detiene.

Para enterarte mientras usás otra ventana, activá **Ajustes** → **Avisos**: te llega un aviso del sistema cuando una VPN se corta y otro cuando vuelve. Clic en el aviso para ir a la ficha del cliente. El Hub tiene que estar abierto en el navegador. Si se bloqueó por inactividad, avisa igual; si lo cerraste con **Bloquear**, no.

No reconecta sola una VPN que pide un código, ni insiste si el servidor rechaza tu usuario dos veces, para no bloquearlo. Tampoco después de reiniciar la PC o Docker.

### Navegador en la red del cliente

Con la VPN conectada, **Navegador** abre el navegador de tu PC en una ventana que sale por esa VPN. Escribí la IP como si estuvieras en la oficina del cliente. Si entrás seguido a una página, cargala como equipo de tipo **Web** y se abre con un clic.

- Usa tu navegador predeterminado si es Edge, Chrome o Brave. Si no, el primero de esos que encuentre. En Linux también sirve Firefox.
- Cada cliente tiene su propia ventana y su propio perfil: podés abrir dos clientes con la misma IP. Tus favoritos, extensiones y claves de siempre no aparecen ahí.
- Tu navegación habitual no cambia ni pasa por ninguna VPN.
- Es normal que avise que el certificado no es de confianza: los routers suelen traer uno propio.

Para otros programas que admitan proxy (PuTTY, WinSCP, Firefox), `⋯` → **Usar en otro programa** → **proxy de este cliente** da una dirección SOCKS5. Solo pasan conexiones TCP: `ping` no funciona.

### Pasar archivos

Con una sesión SSH o RDP abierta, arrastrá archivos o carpetas enteras sobre ella, o tocá **Archivos**. Un clic en un archivo del equipo lo descarga a tu carpeta de descargas; para una carpeta, tocá la flecha de su derecha y baja en un `.zip`. Si ya existe algo con ese nombre, pregunta antes de reemplazarlo.

| | SSH | RDP |
|---|---|---|
| Dónde quedan | En la carpeta que muestra el panel; empieza en la de tu usuario | En la unidad **AdminHub**, dentro de *Este equipo* |
| Traer un archivo | Navegá hasta él y tocalo | Copialo a esa unidad desde el equipo y tocalo en el panel |
| Qué hace falta | Que el servidor admita SFTP, como casi todos los Linux. Muchos routers y switches no | Que el servidor permita unidades redirigidas. Algunas empresas lo bloquean |

- Por SSH, los archivos usan su propia conexión. Si la contraseña no está guardada, la pide una vez.
- La unidad de RDP es un lugar de paso: el equipo no ve los discos de tu PC, y se vacía al desconectar la VPN. En un Linux con xrdp aparece como `thinclient_drives/GUACFS`.
- Si subís una carpeta que ya existe, **Combinar** reemplaza los archivos que se llaman igual y conserva el resto. Si cancelás o algo falla, se quita lo que se había agregado; lo ya reemplazado queda reemplazado.
- Si se corta la VPN a mitad de una carpeta, puede quedar una parte en el equipo. Cuando vuelva, tocá **Reintentar** y después **Combinar**.
- Si algo de la carpeta no se pudo descargar (por permisos, por ejemplo), el `.zip` trae un archivo `_Diferencias con el equipo.txt` que lo detalla. Ahí también figuran los nombres que hubo que cambiar porque Windows no los admite.
- **Subir una carpeta** no incluye las subcarpetas vacías, porque el navegador no las informa. Arrastrándola, sí. El máximo es de 50.000 archivos.
- Cerrar el panel no corta una subida; cerrar la pestaña, sí.

### Comandos guardados

Con una sesión SSH o Telnet abierta, tocá **Comandos** y después **Nuevo comando**. Puede servir para todos los clientes o solo para ese.

- Un clic lo **escribe** en la consola sin ejecutarlo, para que lo revises o lo completes. **▶** lo ejecuta.
- Si tiene varias líneas, primero te las muestra: la consola las ejecuta una tras otra.
- Se escribe donde esté el cursor. Si en la consola hay otro programa abierto (`vim`, `less`), lo recibe ese programa.
- En un servidor sin idioma configurado (`LANG` vacío), la consola puede alterar las tildes, igual que al escribirlas a mano.
- Quedan cifrados y entran en las copias de seguridad, pero se ven en la web: no escribas contraseñas.

### Historial

**Historial**, en la ficha del cliente, muestra a qué equipos entraste, cuándo y cuánto tiempo, con el total de cada día y de cada mes. Se llena solo. **Copiar para planilla** copia el mes para pegarlo en Excel.

- **En la web** cuenta mientras uses la sesión. Tras 15 minutos sin tocarla deja de contar, desde el último uso.
- **Con un programa o el navegador del PC** cuenta mientras siga conectado, aunque no lo toques: el Hub no puede saber si lo estás usando.
- **En el navegador del PC** se anotan las páginas cargadas como equipos, las direcciones IP privadas y los nombres internos (`intranet`, `servidor.local`). Lo demás no, porque el navegador también se conecta solo a sus propios servicios. Si una página del cliente no aparece, agregala como equipo.
- Lo que usaste a la vez suma una sola vez en los totales. No se anotan los intentos fallidos ni lo que duró menos de 5 segundos.
- Si se corta y volvés antes de 2 minutos, sigue la misma entrada. El tiempo con el PC suspendido no cuenta.
- Queda en este PC, cifrado, y entra en las copias de seguridad. Guarda las últimas 10.000 entradas. Podés quitar una o borrar todo.

**Tu actividad**, en el inicio, junta el historial de todos los clientes: tiempo total comparado con el período anterior, promedio por día, tiempo por día, por cliente y por equipo. Se elige entre hoy, los últimos 7 días, este mes y el mes pasado, y el Hub recuerda el último que usaste.

- Pasá el mouse por un día para ver a qué clientes entraste, o usá **Ver tabla**.
- Un clic en un cliente abre su ficha. Un clic en un equipo lo abre, y conecta la VPN si hace falta.
- Si borrás algo del historial, también sale de acá.

### Inicio de sesión automático

Guardá las claves en el formulario del cliente y no se vuelven a pedir:

| Acceso | En la web | En el PC |
|---|---|---|
| VPN | Automático | Automático |
| SSH | Automático | Automático |
| VNC | Automático | Automático |
| RDP | Automático | Escritorio remoto pide la contraseña: no hay forma de dársela sin exponerla |
| Telnet | Automático | Pide usuario y contraseña |

Los programas del PC nunca reciben una clave guardada. En VNC y SSH, el Hub inicia la sesión por ellos.

### Claves SSH

En el equipo, `⋯` → **Crear clave SSH**. El Hub genera una clave exclusiva, la instala en el servidor, comprueba que funcione y recién entonces borra la contraseña guardada. Usá **Ed25519**; **RSA 4096** es para servidores antiguos.

La instalación automática funciona en servidores con `~/.ssh/authorized_keys` (Linux y similares). En otros equipos, creala sin instalar y copiá la clave pública a mano.

### Aplicaciones gráficas por SSH

Abrí el equipo SSH y ejecutá la aplicación con `&` para seguir usando la terminal:

```bash
gedit /etc/hosts &
```

La ventana aparece sobre la terminal, en la misma pestaña. Se puede mover, cambiar de tamaño y maximizar. Al cerrar la pestaña se cierran también sus aplicaciones.

El servidor remoto necesita `X11Forwarding yes` en `/etc/ssh/sshd_config` y el programa `xauth` (`apt install xauth` o `dnf install xorg-x11-xauth`). Si `echo $DISPLAY` no muestra nada, falta alguno de los dos. La terminal funciona igual.

En routers, switches o equipos muy antiguos, desmarcá **Permitir aplicaciones gráficas (X11)** en el equipo para usar la terminal clásica.

### Fortinet: SSL o IPsec

Fortinet retiró la VPN SSL de túnel en FortiOS 7.6.3. Si el cliente ya migró, usá **Fortinet IPsec**; **Fortinet SSL** sigue disponible para los que no.

| Dato | Dónde está |
|---|---|
| Clave compartida (PSK) | La da el administrador del FortiGate. FortiClient la guarda, pero no la muestra |
| Versión de IKE | IKEv2 por defecto. Marcá **Usar IKEv1** si así figura en FortiClient |
| ID local | En *Más opciones*, si en FortiClient hay un *Local ID* |
| Redes del cliente | Las que alcanza la VPN. Vacío envía todo por ella |

El cifrado se negocia solo. No funciona si el FortiGate exige inicio de sesión por navegador (SAML), IPsec sobre TCP, *Network ID* o verificación del equipo.

### OpenVPN

Elegí el archivo `.ovpn` que te dio el cliente con **Elegir archivo…**, o pegá su contenido. Usuario y contraseña van aparte; si la VPN entra solo con el certificado, dejalos vacíos.

| Si… | Hacé esto |
|---|---|
| Te dieron varios archivos (`ca.crt`, `cliente.crt`, `cliente.key`) | Pegá cada uno al final del `.ovpn`, entre `<ca>` y `</ca>`, `<cert>` y `</cert>`, `<key>` y `</key>`. El mensaje de error dice cuál falta |
| El servidor tiene muchos años | *Más opciones* → **Servidor antiguo**. Acepta cifrados débiles: usalo solo si hace falta |
| Todo el tráfico va por el cliente, o falta una red | *Más opciones* → **Redes del cliente**. Vacío usa las que indica el servidor |

El Hub usa solo las opciones de conexión del archivo: los comandos que traiga no se ejecutan. No funciona con archivos `.p12` separados, a través de un proxy, ni si el servidor pide el código en un segundo paso, después de la contraseña.

### Doble factor

En Fortinet SSL, Fortinet IPsec y OpenVPN, marcá **Pide código de doble factor**. El código se pide en cada conexión y no se guarda.

## Mantenimiento

### Actualizar

Al pie de la lista de clientes, **Actualizaciones** se destaca cuando sale una versión nueva o hay componentes para renovar. Tocá **Actualizar** y el Hub hace todo.

| Qué detecta | Cada cuánto |
|---|---|
| Versiones publicadas de Admin Hub | 6 horas, mientras el asistente está en uso |
| Versiones nuevas de Node y `guacd`, y paquetes de Debian de cada imagen | 24 horas |

- Necesita el [asistente](#asistente-para-programas-y-documentos), Git y que hayas instalado con `git clone`. El asistente usa tu sesión de Git, así que también sirve con una copia privada del repositorio.
- Las VPN siguen conectadas; cada una usa su imagen nueva la próxima vez que la conectes. Las sesiones abiertas se cierran si el Hub se reinicia.
- Si la versión nueva no se puede construir o no arranca, vuelve sola a la anterior.
- Tus cambios locales se conservan. Si chocan con la versión nueva, avisa y no toca nada.

### Publicar una versión

Los cambios que se suben a `main` no le llegan a nadie hasta que se publica una versión. Con todo subido y probado:

```bash
gh release create v1.1.0 instalar.cmd instalar.sh --title "Admin Hub 1.1.0" --generate-notes
```

- El nombre tiene que ser `v` y tres números. Sube el último si solo se corrigen errores, el del medio si hay funciones nuevas y el primero si algo obliga a adaptarse. Uno con agregados, como `v1.1.0-beta`, se puede publicar para probar: el Hub no lo ofrece.
- Adjuntá siempre los dos instaladores.
- Si una versión salió mal, `gh release delete v1.1.0 --cleanup-tag` hace que deje de ofrecerse. Quien ya la instaló sigue con ella hasta que publiques otra con un número mayor.

### Otras tareas

| Tarea | Comando |
|---|---|
| Actualizar a mano | Volvé a ejecutar el instalador |
| Probar lo que todavía no se publicó | `git pull` y después `docker compose up -d --build` |
| Ver el registro del Hub | `docker compose logs -f` |
| Detener el Hub | `docker compose down` (desconectá antes las VPN desde la web) |

### Copias de seguridad

El Hub guarda una copia por día en `data/copias`, cifrada, y conserva las últimas 30. Para no depender de un solo disco, en **Ajustes → Elegir carpeta** indicá otro disco o una carpeta de red.

- La copia del día se actualiza sola cuando hay cambios, mientras el asistente está en uso. Si algo falla, el botón **Ajustes** pasa a decir **Revisá las copias**.
- Varias personas pueden usar la misma carpeta: cada instalación guarda archivos con su propio nombre.
- No incluye los documentos de los clientes, solo su ubicación.

| Quiero… | Cómo |
|---|---|
| Volver a como estaba otro día | **Ajustes → Restaurar…** y elegir la fecha |
| Usar una copia de la carpeta elegida | **Ajustes → Restaurar… → Elegir un archivo** |
| Mudarme de PC | En la instalación nueva, **Ya tengo una copia de seguridad** |

Se pide la contraseña maestra que tenía el Hub al hacer la copia, y esa queda en uso. Antes de reemplazar los datos se guarda lo que había, por si querés deshacerlo.

### Cambiar la contraseña maestra

**Ajustes → Cambiar contraseña**. Las copias anteriores se siguen abriendo con la vieja: si alguien la conoce, borralas de `data/copias` y de la carpeta que hayas elegido.

## Problemas frecuentes

| Síntoma | Qué revisar |
|---|---|
| "El Hub no responde" | Que Docker esté encendido y `docker compose ps` muestre `healthy` |
| El puerto 8420 está ocupado | Cambiá `HUB_PORT` en `.env` |
| **Abrir con…** no abre nada | Que el asistente esté instalado y que hayas aceptado el aviso del navegador |
| No aparece una carpeta de red | Abrila antes en el explorador de archivos, para que el sistema tenga la sesión iniciada, o pegá su ruta completa |
| "Hay que iniciar el asistente" | Tocá **Iniciarlo** y aceptá el aviso del navegador |
| SSH avisa que cambió la identidad | Verificá con el cliente que el servidor se haya reinstalado. Si es así, **Editar** → *Olvidar la identidad del servidor* |
| Fortinet IPsec no responde | Cambiá la versión de IKE y revisá el ID local |
| Fortinet IPsec rechaza el código | El Hub lo envía pegado a la contraseña, como pide Fortinet para otros clientes. No sirve con códigos que llegan por correo |
| La actualización no puede consultar el repositorio | Ejecutá `git pull` una vez en la carpeta del proyecto, para iniciar la sesión de Git |
| La VPN conecta, pero no llego a nada desde el PC | Cada VPN vive aislada dentro del Hub, para poder usar varias a la vez. Para páginas web, tocá **Navegador**; para lo demás, abrí el equipo desde el Hub o usá el [proxy del cliente](#navegador-en-la-red-del-cliente) |
| El navegador del cliente dice que no hay conexión con el proxy | La VPN se desconectó. Conectala y volvé a tocar **Navegador** |
| Un equipo no responde con la VPN conectada | La ficha dice el motivo debajo de cada equipo. **Comprobar** lo prueba de nuevo |
| La VPN no conecta | **Ver registro** en la ficha del cliente: se actualiza solo mientras conecta |
| Fortinet rechaza el certificado | El registro muestra su huella. Verificala con el cliente antes de cargarla en *Más opciones de VPN* |
| RDP escribe símbolos equivocados | *Opciones de RDP → Teclado*: debe coincidir con el del servidor |
| En RDP no aparece la unidad **AdminHub** | El servidor puede tener bloqueada la redirección de unidades: es una directiva de Windows. Si la sesión ya estaba abierta antes de actualizar el Hub, cerrala y volvé a abrirla |
| En Linux con xrdp el teclado falla después de `@` | Es un problema de xrdp con AltGr. Usá SSH o VNC, o probá otro teclado |

## Seguridad

- El Hub controla Docker, lo que equivale a ser administrador del equipo. Solo escucha en `127.0.0.1`: **no lo publiques en la red**.
- Credenciales, clientes y notas se guardan cifrados en `data/vault.json`. Esa carpeta, `documentos` y `.env` están excluidos de Git.
- **Las claves guardadas no se pueden ver ni exportar**: ni la web, ni la API, ni los registros las devuelven. Solo se pueden reemplazar o borrar.
- Cambiar el destino de una clave guardada exige la contraseña maestra, para que nadie la desvíe a otro servidor.
- Las claves se borran del contenedor de la VPN apenas conecta. Las claves SSH pasan a un agente, que firma pero no las entrega.
- SSH recuerda la identidad de cada servidor desde la primera conexión y, si cambia, corta antes de enviar tu clave.
- Las carpetas se leen con los permisos de tu usuario, solo mientras usás la web, y los documentos no se modifican ni se copian. Lo único que escribe el asistente son las [copias de seguridad](#copias-de-seguridad), cifradas, en la carpeta que elijas. Al actualizar, solo ejecuta Git y Docker Compose en la carpeta del proyecto, y solo si lo pedís desde la web. El asistente termina al tocar **Bloquear** o tras 30 minutos sin uso.
- El proxy de **Navegador** no pide clave y queda abierto mientras dure la VPN: otros programas de tu equipo podrían usarlo para llegar a la red del cliente. No da acceso a las claves guardadas ni a los servicios internos del Hub.
- Mientras usás un programa del PC o un puerto local, otros programas de tu equipo pueden conectarse a ese puerto. El de VNC, que ya inicia sesión, acepta una sola conexión.

**Límite**: para iniciar sesión sola, la clave tiene que descifrarse en la memoria del Hub mientras está desbloqueado. Quien ya sea administrador de tu PC en ese momento (o un virus con ese permiso) podría extraerla; ningún programa puede impedirlo. Con el Hub bloqueado por reinicio, solo queda el archivo cifrado. Usá una contraseña maestra larga y cifrá el disco con BitLocker o LUKS.

## Desarrollo

- [Arquitectura](docs/arquitectura.md)
- [Crear un plugin de VPN](docs/plugins-vpn.md)
- [Estado y pendientes](docs/estado.md)
- [Contexto para Claude Code](CLAUDE.md)

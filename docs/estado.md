# Estado y pendientes

Actualizá este archivo cuando algo se pruebe o cambie.

## Verificado con el laboratorio (Windows 11, Docker Desktop)

- Dos VPN simultáneas, WireGuard y L2TP/IPsec, con la misma IP remota.
- Fortinet IPsec contra un FortiGate simulado con strongSwan: IKEv2 con EAP, IKEv1 Aggressive con XAuth y código, distintos grupos DH, renovación de claves, errores y tráfico detrás de un router con NAT (IPsec sobre UDP). Contra un FortiGate real, conecta y pasa tráfico en ambos sentidos.
- OpenVPN contra dos servidores OpenVPN 2.6: uno actual (UDP, `tls-crypt`, usuario y contraseña, código aparte o pegado) y otro configurado como los antiguos (TCP, TLS 1.0, SHA-1, Blowfish, compresión, clave protegida). También redes y DNS manuales, archivos con comandos, incompletos o con datos equivocados.
- RDP, VNC, SSH clásico y SSH con aplicaciones gráficas.
- Programas externos: TightVNC y SSH en Windows Terminal entran solos. Escritorio remoto llega al equipo; el inicio de sesión no se completó en la prueba.
- Cerrar la ventana de la terminal termina la sesión SSH.
- Claves SSH Ed25519: creación, instalación e ingreso.
- Claves guardadas: no salen por la API, no se pueden desviar y no quedan en los contenedores.
- Asistente de Windows con enlaces reales; el de Linux, en un contenedor Debian con programas simulados.
- Explorador de carpetas, búsqueda en 20.000 archivos y vista rápida de 60 MB, con los asistentes de Windows y Linux.
- Limpieza de imágenes viejas, sin tocar las que están en uso ni las de otros proyectos.
- Actualización desde la web con los asistentes de Windows y Linux (este, en Git Bash): versiones publicadas, retiradas y de prueba, cambios sin publicar, paquetes, vuelta atrás si no construye o no arranca, y cambios locales que chocan.
- Navegador por la VPN: Edge real con la orden del asistente, HTTPS a la misma IP en dos clientes a la vez. En Linux se verificó solo la orden que arma para Chrome y Firefox.
- Comprobación de equipos: responde, puerto cerrado, fuera de las redes de la VPN, sin respuesta y nombre inexistente. También cuando un equipo se apaga y vuelve.
- Notas generales: se guardan solas, sobreviven al reinicio y dos pestañas no se pisan.
- Instaladores con el archivo suelto: en Windows 11 con Git y Docker ya instalados, y en un Debian vacío dentro de un contenedor. Repetirlos conserva los datos. Falta probar en Windows la instalación de Git y Docker con winget, y en Linux un equipo con escritorio.
- Si Docker Hub rechaza una consulta de actualizaciones, el Hub sigue en marcha y muestra el motivo.
- Equipos editados aparte del cliente: agregar, editar, duplicar y eliminar, sin perder claves ni poder desviarlas.
- Reconexión automática: L2TP, WireGuard, OpenVPN y Fortinet IPsec cortados desde el servidor o desde adentro; clave rechazada, VPN con código, recuperación espontánea y cancelar.
- Identidad del servidor en la terminal SSH clásica: otro puerto, equipos ya conocidos, servidor reemplazado, otro tipo de clave y olvidarla.
- Archivos por SSH (con contraseña y con clave) y por RDP contra xrdp, en los dos sentidos: nombres con tildes y símbolos, 150 MB, archivos vacíos, permisos, reemplazo, cortes a la mitad y equipos sin SFTP. Con 50 ms de demora, 6 MB/s de subida y 10 de bajada.
- Carpetas enteras por SSH y por RDP contra xrdp, en los dos sentidos, en Edge y Chrome reales: subcarpetas vacías, combinar, cancelar y reintentar, un corte de la VPN a la mitad, 10.000 archivos, disco lleno, permisos, enlaces y nombres que Windows no admite. Con 50 ms de demora, mil archivos chicos suben en 5 segundos y bajan en 7. El `.zip` se extrae bien con el Explorador de Windows, también con archivos de más de 4 GB.
- Comandos guardados: generales y por cliente, en la terminal SSH clásica y en la gráfica. 2.300 caracteres con tildes y símbolos llegan iguales.
- Sesiones en Edge y Chrome reales, automatizados y sin ventana: `Ctrl+K` llega a la consola, aviso antes de cerrar, pantalla completa con su barra y el teclado del equipo, varias consolas del mismo equipo, tamaño de letra en vivo (en la clásica y en la gráfica) y `Ctrl+Alt+Supr` por RDP (xrdp) y VNC.
- Terminal SSH clásica: 50 aperturas seguidas con 10 y 20 ms de demora, sin errores. Antes de corregir el aviso de tamaño fallaban 3 de cada 14.
- Inicio y buscador en Edge y Chrome reales: conectados, últimos equipos, búsqueda de equipos por nombre, IP y tipo, con teclado y con mouse, y en pantallas angostas.
- Tarjetas y gráficas del inicio en Edge y Chrome reales, con tres meses de historial inventado: los totales coinciden con una cuenta aparte, minuto por minuto, también con cambio de hora, en otra zona horaria y el primer día del mes. En claro y oscuro, de 420 a 1920 px.
- Pestañas en Edge y Chrome reales: agrupadas por cliente, ordenadas arrastrando sin cortar ni recargar nada, plegadas con las sesiones abiertas, y marcadas al cortarse aunque estén plegadas. Tema claro, oscuro o el del sistema.
- Dos sesiones a la par en Edge y Chrome reales: cada clic elige a cuál va el teclado, copiar de una y pegar en la otra, pantalla completa y ventana angosta.
- Avisos de VPN cortada en Edge y Chrome reales, y con Edge minimizado 7 minutos: llegan a los 2 segundos, aunque el navegador frene los relojes de la página. También con el Hub bloqueado por inactividad.
- Telnet: entrada automática en un Linux real y en un switch simulado que pide `Username:` o solo la clave; terminal del PC y comandos guardados. El `telnetd` clásico de Linux pide 8 bits y `guacd` no los acepta: según la demora de la red, puede perder los acentos. Se corrige con `stty -istrip`.
- Historial: sesiones web, puertos locales, terminal del PC y Edge reales; inactividad, suspensión, cortes y límites, con un reloj simulado.
- Copias de seguridad: diaria en el PC, en una carpeta elegida con los asistentes de Windows y Linux, límite de 30, restaurar, deshacer y empezar un Hub vacío desde una copia.
- Cambio de contraseña maestra: cierra los otros ingresos y las copias viejas siguen abriendo con la anterior.
- Bloqueo por inactividad: tapa la web, corta el teclado en el servidor y al volver sigue la misma sesión SSH.
- Alta, edición y borrado de clientes; documentos; notas; reinicio del Hub.

## Sin probar

- Fortinet SSL contra un FortiGate real (solo el aviso de servidor inexistente).
- L2TP, WireGuard y OpenVPN contra servidores reales de clientes. En OpenVPN, tampoco el modo puente (`dev tap`).
- RDP contra Windows (el laboratorio usa xrdp), incluida la unidad AdminHub.
- Linux nativo y macOS.
- Documentación en un servidor SMB real (se probó `\\localhost\C$`).
- Historial con Escritorio remoto y una suspensión reales.
- Telnet contra equipos de red reales.
- `Ctrl+Alt+Supr` contra Windows, y `Alt+Tab`, Windows y `Ctrl+W` en pantalla completa con un teclado real (se comprobó que el Hub pide el teclado al navegador).
- Reconexión con cortes reales de internet y después de suspender el PC, y la de Fortinet SSL.
- Terminal SSH clásica contra routers y switches antiguos.
- Copias de seguridad en una carpeta de red real.
- Detección de una versión nueva de `guacd` o de Node cuando exista (se probó solo que hoy no hay).
- El asistente en un escritorio Linux real, y su apertura desde el navegador en Windows (se probó llamándolo directamente).
- Claves RSA 4096 contra un servidor antiguo.

## Pendiente

- Plugins de IPsec genérico y OpenConnect.
- OpenVPN: código en un segundo paso (`CRV1`), proxy HTTP y archivos `.p12` separados.
- Fortinet IPsec: IPsec sobre TCP, `network-id`, EAP-TTLS y certificados de usuario.
- Fortinet con inicio de sesión por navegador (SAML).
- Inicio de sesión de Telnet en la terminal del PC.

## Descartado

- VPN nativas de Windows y servicio .NET: el proyecto debe ser web y multiplataforma.
- Verificación de equipo propia de clientes VPN oficiales (host check): no hay forma de cumplirla desde un contenedor.

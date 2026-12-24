# Estado y pendientes

Actualizá este archivo cuando algo se pruebe o cambie.

## Verificado con el laboratorio (Windows 11, Docker Desktop)

- Dos VPN simultáneas, WireGuard y L2TP/IPsec, con la misma IP remota.
- RDP, VNC, SSH clásico y SSH con aplicaciones gráficas.
- Alta, edición y borrado de clientes; documentos; notas; reinicio del Hub.

## Sin probar

- Fortinet contra un FortiGate real (solo el aviso de servidor inexistente).
- L2TP y WireGuard contra servidores reales de clientes.
- RDP contra Windows (el laboratorio usa xrdp).
- Linux nativo y macOS.
- Documentación en una carpeta SMB.
- Telnet.

## Pendiente

- Plugins de OpenVPN, IPsec y OpenConnect.
- Fortinet con inicio de sesión por navegador (SAML).
- Transferencia de archivos en RDP y SSH.
- Consolas web de los clientes (routers, iLO, etc.) a través de su VPN.
- Reconexión automática de una VPN caída.
- Guardar y verificar las huellas de los servidores SSH.
- Cambiar la contraseña maestra.

## Descartado

- VPN nativas de Windows y servicio .NET: el proyecto debe ser web y multiplataforma.
- Verificación de equipo propia de clientes VPN oficiales (host check): no hay forma de cumplirla desde un contenedor.

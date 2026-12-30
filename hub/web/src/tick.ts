// Reloj en un hilo aparte: el navegador frena los de una ventana tapada o minimizada a uno por minuto, y un corte de la VPN se notaría tarde.
onmessage = e => { setInterval(() => postMessage(0), e.data) }

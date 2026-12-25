# DalePlay — cliente web

> Documentación actualizada de producto, paridad entre clientes y releases en `/home/javier/Documents/Projects/DalePlay/docs/` (`FEATURES.md`, `TESTING.md`, `RELEASE_CHECKLIST.md`, `API_CONTRACT.md`). Este README conserva notas técnicas históricas (la app antes se llamaba VODflix).

Cliente web estático de **VODflix** (sin frameworks, sin CDNs ni recursos de terceros). Es un espejo de `server/web/` del repositorio [`VODflix-server`](https://github.com/GreicodexJM/VODflix-server), que es donde el servidor lo sirve en `/` y donde se mantiene el código en ejecución.

## Contenido

| Archivo | Descripción |
|---|---|
| `index.html` | Punto de entrada. Carga `app.js` (diferido) y `vendor/hls.min.js`. |
| `app.js` | SPA en JavaScript vanilla: login/catálogo/ficha/releases/reproductor, router por hash e historial. |
| `style.css` | Hoja de estilos responsive (móvil y escritorio), tema oscuro. |
| `strings/es.json` | Todos los textos de la interfaz (español). |
| `favicon.svg` | Icono de la pestaña. |
| `vendor/hls.min.js` | [hls.js](https://github.com/video-dev/hls.js) 1.7.5 (Apache-2.0), incluido localmente. Licencia en `vendor/hls.LICENSE.txt`. |

## Cómo funciona

- Habla únicamente con la API del servidor VODflix en el mismo origen (`/api/*`).
- La CSP del servidor solo permite recursos propios (`'self'` + `blob:` para MediaSource/worker).
- Reproduce HLS con hls.js (MSE). Si hls.js no estuviera disponible, usa el HLS nativo (Safari).
- Pide `POST /api/play` con `client: "web", hls: true` y reproduce el `hlsUrl` devuelto; muestra el tráiler local durante la cuenta regresiva cuando la ETA es alta.
- Autenticación: el servidor decide. En la LAN (`auth.lanBypass=true`) entra directo sin login; desde Internet exige cookie de sesión (`POST /api/auth/login`).
- Preferencia de audio (Latino/Castellano/Español/Cualquiera) guardada en `localStorage`.

## Uso

El servidor VODflix sirve esta carpeta en `http://<IP-del-servidor>:8787/` y la incluye en `server/web/`. Para una copia independiente, sirve esta carpeta con cualquier servidor estático y haz proxy de `/api/*` y `/web/strings/es.json` hacia `VODflix-server`.

Documentación completa del sistema: [VODflix-server](https://github.com/GreicodexJM/VODflix-server).

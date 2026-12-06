# El Radar de Repuestos

Primera versión del buscador web de repuestos.

## Archivos
- `index.html`: estructura de la página.
- `style.css`: diseño visual.
- `script.js`: lectura de datos, búsqueda aproximada, filtros y clasificación.
- `repuestos.csv`: datos de muestra exportados desde el Excel compartido.

## Probar en el computador
No abras `index.html` con doble clic, porque el navegador puede bloquear la lectura del CSV.
La forma recomendada es ejecutar un servidor local desde esta carpeta:

```bash
python -m http.server 8000
```

Después abre `http://localhost:8000`.

## Publicar
Sube los cuatro archivos a la raíz del repositorio y activa GitHub Pages desde Settings > Pages > Deploy from a branch > main > /(root).

## Actualizar datos
Exporta la hoja de Excel como CSV UTF-8 y reemplaza `repuestos.csv`. Mantén los encabezados de columna.

## Nota
La búsqueda aproximada usa Fuse.js y la lectura del CSV usa Papa Parse, cargados desde jsDelivr. La página requiere conexión a Internet para descargar esas bibliotecas.

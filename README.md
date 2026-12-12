# Captuideas (app instalable)

Biblioteca personal de links, recetas, código y notas. Es una web app (PWA) que se instala en el iPhone desde Safari > Compartir > Añadir a pantalla de inicio.

- Datos: Supabase (tabla `items`, cada fila solo visible para su dueño; solo se puede crear una cuenta).
- Título, resumen y etiquetas: función `supabase/functions/enrich`. Lee los datos públicos del link y, si existe el secreto `GROQ_API_KEY` en Supabase, usa la IA gratuita de Groq. La clave vive solo en el servidor.
- `config.js` lleva la clave *publishable* de Supabase, que está hecha para ir en el navegador.

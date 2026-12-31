# Publicar una versión

Los cambios que se suben a `main` no le llegan a nadie hasta que se publica una versión. Con todo subido y probado:

```bash
gh release create v1.1.0 instalar.cmd instalar.sh --title "Admin Hub 1.1.0" --generate-notes
```

- El nombre tiene que ser `v` y tres números. Sube el último si solo se corrigen errores, el del medio si hay funciones nuevas y el primero si algo obliga a adaptarse. Uno con agregados, como `v1.1.0-beta`, se puede publicar para probar: el Hub no lo ofrece.
- Adjuntá siempre los dos instaladores.
- Si una versión salió mal, `gh release delete v1.1.0 --cleanup-tag` hace que deje de ofrecerse. Quien ya la instaló sigue con ella hasta que publiques otra con un número mayor.

Para probar en un PC lo que todavía no se publicó: `git pull` y después `docker compose up -d --build`.

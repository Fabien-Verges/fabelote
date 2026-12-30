#!/bin/sh
# ── Le nom du site, écrit dans la page au démarrage ──────────────────────────
# L'image est la même pour tout le monde ; le nom, l'accroche et l'adresse
# viennent du .env. Exécuté par l'image nginx avant qu'elle ne serve quoi que ce
# soit : changer de nom demande de recréer le conteneur, pas de le reconstruire.
#
# awk et non sed : un nom qui contient &, / ou \ y passerait pour du code. Et
# ENVIRON plutôt que -v, qui interprète les barres obliques inverses.
set -eu

ROOT="${WEB_ROOT:-/usr/share/nginx/html}"
# Les originaux, marqueurs compris : un simple redémarrage repart de là.
BLANK="${WEB_BLANK:-/usr/share/app-blank}"
CUSTOM="${CUSTOM_DIR:-/custom}"
export APP_NAME="${APP_NAME:-Fabelote}"
export APP_TAGLINE="${APP_TAGLINE:-C’est comme la belote, mais en pareil.}"
export PUBLIC_URL="${PUBLIC_URL:-}"
export CARD_BACK_URL=""

# Le dos des cartes. Une image introuvable ne doit pas empêcher de jouer : on le
# dit, et les cartes gardent leur dos d'origine.
rm -f "$ROOT"/card-back.*
if [ -n "${CARD_BACK:-}" ]; then
  FILE="$CUSTOM/$(basename "$CARD_BACK")"
  EXT=$(printf %s "${FILE##*.}" | tr 'A-Z' 'a-z')
  case "$EXT" in
    png|jpg|jpeg|webp|svg)
      if [ -r "$FILE" ]; then
        cat "$FILE" > "$ROOT/card-back.$EXT"
        chmod a+r "$ROOT/card-back.$EXT"
        # L'empreinte dans l'adresse : une image remplacée est vue tout de suite.
        CARD_BACK_URL="/card-back.$EXT?v=$(md5sum "$FILE" | cut -c1-8)"
        echo "40-app-name.sh: dos des cartes : $CARD_BACK"
      else
        echo "40-app-name.sh: CARD_BACK : $CARD_BACK est introuvable dans custom/, dos d'origine" >&2
      fi ;;
    *) echo "40-app-name.sh: CARD_BACK : il faut un png, jpg, webp ou svg, dos d'origine" >&2 ;;
  esac
fi

fill() { # $1 : le nom du fichier — $2 : html ou json, la façon d'échapper
  KIND="$2" awk '
    function swap(s, from, to,   out, i) {
      out = ""
      while ((i = index(s, from)) > 0) {
        out = out substr(s, 1, i - 1) to
        s = substr(s, i + length(from))
      }
      return out s
    }
    function safe(s) {
      gsub(/[\001-\037]/, " ", s)
      if (ENVIRON["KIND"] == "json") { s = swap(s, "\\", "\\\\"); return swap(s, "\"", "\\\"") }
      s = swap(s, "&", "&amp;"); s = swap(s, "<", "&lt;"); s = swap(s, ">", "&gt;")
      return swap(s, "\"", "&quot;")
    }
    BEGIN {
      name = safe(ENVIRON["APP_NAME"]); tagline = safe(ENVIRON["APP_TAGLINE"])
      url = ENVIRON["PUBLIC_URL"]; sub(/\/+$/, "", url); url = safe(url)
      back = safe(ENVIRON["CARD_BACK_URL"])
    }
    {
      line = swap($0, "__PUBLIC_URL__", url)
      line = swap(line, "__CARD_BACK__", back)
      # Le nom en dernier : son contenu ne doit pas passer pour un marqueur.
      print swap(swap(line, "__APP_TAGLINE__", tagline), "__APP_NAME__", name)
    }
  ' "$BLANK/$1" > "$ROOT/$1"
}

fill index.html html
fill manifest.webmanifest json
echo "40-app-name.sh: « $APP_NAME »"

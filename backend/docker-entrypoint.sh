#!/bin/sh
set -e
case "$1" in
  api)
    shift
    exec uvicorn api.main:app --host "${API_HOST:-0.0.0.0}" --port "${API_PORT:-8000}" "$@"
    ;;
  collector)
    shift
    exec python -m collector "$@"
    ;;
  *)
    exec "$@"
    ;;
esac

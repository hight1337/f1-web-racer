#!/bin/sh
# usage: run.sh script.py [mode]
mkdir -p "$(dirname "$0")/out"
"/c/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --factory-startup -P "$(cygpath -w "$(dirname "$0")/$1")" -- ${2:-preview} 2>&1 | grep -vE "^(Fra:|Saved|Time:| Time|$)" | tail -${3:-25}

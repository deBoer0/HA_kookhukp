#!/bin/sh
# Test the Python part the way it is in the Android app: without Home Assistant, which
# also brings its own replacement of voluptuous.
# Needs: pip install pytest pytest-freezer tzdata voluptuous==0.16.0
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
package="$work/custom_components/kookhulp"
mkdir -p "$package" "$work/tests"
touch "$work/custom_components/__init__.py" "$package/__init__.py" "$work/tests/__init__.py"
while read -r name; do
    cp "$root/custom_components/kookhulp/$name.py" "$package/"
done < "$root/android/shared-modules.txt"
cp "$root"/android/app/src/main/python/*.py "$work/"
cp "$root/tests/allocation_cases.json" "$work/tests/"
# The others are about Home Assistant itself.
for test in "$root"/tests/test_*.py; do
    grep -q "homeassistant" "$test" || cp "$test" "$work/tests/"
done
cd "$work"
python -m pytest -q -p no:cacheprovider tests

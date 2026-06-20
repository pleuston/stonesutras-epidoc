#!/bin/sh
# Validate inscription TEI against tei-epidoc.rng, tolerating the documented
# EDEp-Sino extensions (doc/sino-model.md "Schema-conformance adjustments"):
#   - listWit/witness in sourceDesc (rubbings as first-class witnesses)
# Anything else fails the gate.
# Usage: scripts/validate-epidoc.sh file.xml [more.xml ...]
set -u
# RNG schema location (overridable via $EPIDOC_RNG). The POC keeps it at
# schema/tei-epidoc.rng; the edep_sino origin kept it at test/schema/.
RNG="${EPIDOC_RNG:-$(dirname "$0")/../schema/tei-epidoc.rng}"
[ -f "$RNG" ] || RNG="$(dirname "$0")/../test/schema/tei-epidoc.rng"
status=0
for f in "$@"; do
    errors=$(xmllint --noout --relaxng "$RNG" "$f" 2>&1 \
        | grep 'Relax-NG validity error' \
        | grep -v 'element listWit' \
        | grep -v 'extra content: listWit' \
        | grep -v 'element witness')
    if [ -n "$errors" ]; then
        echo "INVALID: $f"
        echo "$errors"
        status=1
    else
        echo "ok: $f (EpiDoc + sino extensions)"
    fi
done
exit $status

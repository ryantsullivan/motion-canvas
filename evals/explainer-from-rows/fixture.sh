#!/usr/bin/env bash
set -euo pipefail
mkdir -p data
cat > data/support.csv <<'CSV'
month,hours to first reply
January,4.1
February,4.0
March,4.3
April,4.2
May,4.1
June,4.4
July,6.8
August,7.5
September,7.9
CSV

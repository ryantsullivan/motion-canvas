---
expect:
  path: string
  file: string
---

{
"file": "{{input.file}}",
"columns": [
"month",
"days"
],
"count": 4,
"read by": [
{
"scene": "by-month",
"element": "chart"
}
]
}

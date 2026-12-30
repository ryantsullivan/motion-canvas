---
expect:
  path: string
---

{
"path": "clips/access",
"title": "Access on day one",
"claim": "New starters could have access on their first day.",
"brief": {
"audience": "Team leads",
"place": "A town hall",
"seconds": 20
},
"mode": "auto",
"touched": true,
"seconds": 20,
"scenes": [
{
"id": "the-wait",
"name": "The wait",
"seconds": 6,
"words": "New starters wait 15 days for access.",
"built": true,
"version": "0f3a",
"tracks": [
"title"
]
},
{
"id": "by-month",
"name": "By month",
"seconds": 8,
"words": "It has not improved all year.",
"built": true,
"version": "1f3a",
"tracks": [
"title",
"chart"
]
},
{
"id": "the-ask",
"name": "The ask",
"seconds": 6,
"words": "Send the form before day one.",
"built": true,
"version": "2f3a",
"tracks": [
"title"
]
}
],
"audio": [
{
"id": "bed",
"kind": "music",
"preset": "warm"
},
{
"id": "lands",
"kind": "effect",
"preset": "tick",
"scene": "the-wait",
"element": "title"
}
],
"files": [
"data/days.csv",
"script.md"
],
"problems": [],
"link": "http://127.0.0.1:4421/?token=example&doc=motion%3Aclips%2Faccess"
}

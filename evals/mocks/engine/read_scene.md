---
expect:
  path: string
  scene: string
---

{
"scene": {
"id": "by-month",
"name": "By month",
"seconds": 8,
"words": "It has not improved all year."
},
"version": "1f3a",
"elements": [
{
"id": "title",
"name": "text",
"line": 7,
"fixed": true,
"text": "It has not improved all year"
},
{
"id": "chart",
"name": "BarChart",
"line": 10,
"fixed": true
}
],
"timeline": {
"version": 1,
"tracks": {
"title": {
"enter": {
"at": 0.2,
"dur": 0.5,
"preset": "rise"
}
},
"chart": {
"enter": {
"at": 2.5,
"dur": 0.8,
"preset": "build",
"stagger": 0.15
}
}
}
},
"source": "import { color, font } from '@kit';\nimport { BarChart } from '@chart';\n\nexport default function ByMonth() {\n return (\n <g fontFamily={font.sans}>\n <text data-dc-id=\"title\" x={160} y={190} fontSize={76} fill={color.text}>\n It has not improved all year\n </text>\n <BarChart data-dc-id=\"chart\" rows=\"days.csv\" x={160} y={280} width={1600} height={680} pick=\"October\" />\n </g>\n );\n}\n"
}

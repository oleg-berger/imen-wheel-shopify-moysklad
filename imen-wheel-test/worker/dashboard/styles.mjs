export const styles = `
:root {
  color-scheme:dark;
  --bg:#181818; --panel:#1f1f1f; --raised:#242424; --line:#343434;
  --accent:#43b280; --hover:#53c691; --gold:#e3c170; --red:#ff9994;
  --muted:#ababab; --soft:#c5c5c5; --text:#fff;
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  background:var(--bg); color:var(--text); font-variant-numeric:tabular-nums;
}
* { box-sizing:border-box }
[hidden] { display:none !important }
body,h1,h2,p,dl,dd,fieldset { margin:0 }
h1,h2 { font-weight:600; letter-spacing:-.03em; line-height:1.2 }
h1 { font-size:clamp(25px,2.6vw,34px) }
h2 { font-size:18px }
a { color:var(--hover); text-decoration:none }
button,input { font:inherit; color:inherit }
button,input:not([type="checkbox"]) {
  background:var(--raised); border:1px solid #464646; border-radius:9px;
  padding:8px 13px; min-height:38px;
}
button,summary { cursor:pointer; font-weight:500 }
button:hover { border-color:var(--hover) }
button:disabled { opacity:.5; cursor:progress }
button.primary { color:#121212; background:var(--accent); border-color:var(--accent); font-weight:600 }
button.primary:hover { background:var(--hover) }
button,summary,time,code,.badge,.percent { white-space:nowrap }
:focus-visible { outline:2px solid var(--hover); outline-offset:3px }
small { display:block; color:var(--muted); font-size:12px; line-height:1.55; margin-top:3px }
b { font-weight:600; color:var(--text) }
.danger,[role="alert"] { color:var(--red) }
.icon { width:19px; height:19px; flex-shrink:0; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round }
.layout { display:grid; grid-template-columns:238px minmax(0,1fr); max-width:1550px; margin:auto }
aside { display:flex; flex-direction:column; padding:34px 15px 20px; height:100vh; position:sticky; top:0; overflow:auto; border-right:1px solid #2a2a2a }
.brand { display:flex; flex-direction:column; padding:0 12px 38px; gap:2px; color:var(--muted); font-size:13px }
.brand strong { color:white; font-size:25px; font-weight:700; letter-spacing:.16em; line-height:1.2 }
.brand strong span { color:var(--accent) }
nav { display:flex; flex-direction:column; gap:4px; margin-bottom:36px }
nav a { display:flex; align-items:center; gap:11px; color:var(--soft); border-radius:10px; padding:12px; font-weight:500 }
nav a:hover,.stats a:hover { background:#292929; color:white }
nav a[aria-current],.green { color:#76d6a7; background:#22392f }
.count { margin-left:auto; font-size:12px; background:#4b3030; color:var(--red); border-radius:10px; padding:0 6px }
.identity { margin-top:auto; padding:18px 12px 0; overflow-wrap:anywhere; border-top:1px solid var(--line); font-size:13px }
.identity a { display:inline-block; margin-top:10px }
main { min-width:0; padding:36px clamp(18px,3vw,52px) 52px }
header { margin-bottom:28px }
.topline,.title,.heading,.period,.refresh,.actions,.groups { display:flex; gap:12px; align-items:center; flex-wrap:wrap }
.topline,.title { justify-content:space-between }
.heading { gap:16px }
.refresh { margin-left:auto; font-size:12px; text-align:right; color:var(--soft) }
.refresh small { margin:0 }
#reload { display:grid; place-items:center; padding:9px }
.period { margin-top:12px; color:var(--muted); font-size:13px }
.mobile-zone { display:none }
.badge { display:inline-flex; padding:4px 9px; border-radius:14px; align-items:center; line-height:1.4; font-weight:500; font-size:12px; background:#303030; color:var(--soft) }
.badge.green { background:#22392f; color:#76d6a7 }
.badge.red { background:#462d2c; color:var(--red) }
.badge.gold { background:#3b3323; color:var(--gold) }
.period .badge:before { content:""; width:6px; height:6px; background:currentColor; border-radius:50%; margin-right:7px }
section { --pad:clamp(15px,1.8vw,26px); min-width:0; padding:var(--pad); border:1px solid #303030; border-radius:18px; background:var(--panel); margin-bottom:18px }
section:last-child { margin-bottom:0 }
.title { min-height:28px; margin-bottom:18px }
.more { display:inline-flex; align-items:center; gap:6px; font-size:13px; white-space:nowrap }
.more:hover,.identity a:hover,.actions a:hover { text-decoration:underline }
.more span { font-size:17px }
.summary { display:grid; grid-template-columns:1.05fr 1fr; gap:18px; margin-bottom:18px }
.summary section { margin:0; display:flex; flex-direction:column }
.distribution { display:flex; align-items:center; justify-content:space-between; gap:clamp(18px,2.2vw,50px); flex:1 }
.ring { position:relative; width:44%; max-width:198px; min-width:116px; display:grid; place-items:center }
.ring svg { width:100%; transform:rotate(-90deg); fill:none; stroke-width:13; stroke:currentColor }
.ring div { position:absolute; text-align:center; color:var(--muted); font-size:13px }
.ring strong { display:block; color:var(--text); font-size:clamp(28px,3vw,42px); line-height:1.2; letter-spacing:-.03em }
.mint { color:var(--accent) }
.amber { color:var(--gold) }
.silver { color:#dbdbdb }
.grey { color:#585858 }
dl { flex:auto; min-width:146px }
dl div { display:flex; gap:12px; justify-content:space-between; padding:10px 0 }
dl div+div { border-top:1px solid var(--line) }
dt { color:var(--soft); font-size:13px; display:flex; align-items:center; gap:9px }
dt i { width:8px; height:8px; background:currentColor; border-radius:50% }
dd { font-weight:600 }
.stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; flex:1 }
.stats a { display:flex; flex-direction:column; color:var(--soft); background:var(--raised); padding:14px 16px; gap:8px; border-radius:12px; font-size:13px }
.stats strong { margin-top:auto; font-size:30px; font-weight:500; line-height:1; letter-spacing:-.03em; color:white }
.stats .danger { color:var(--red) }
.scroll { overflow:auto; scrollbar-width:thin }
table { border-collapse:collapse; width:100%; font-size:13px; text-align:left; color:#e3e3e3 }
th,td { padding:13px 10px; vertical-align:top; border-bottom:1px solid var(--line); overflow-wrap:anywhere; min-width:72px }
th { color:var(--muted); font-weight:500; font-size:12px; background:var(--raised); vertical-align:middle; overflow-wrap:normal }
th:first-child { border-radius:9px 0 0 9px }
th:last-child { border-radius:0 9px 9px 0 }
td:first-child { min-width:110px }
td b { display:inline-block; min-width:68px }
td .prize-name { min-width:174px }
.prize-name+small { word-break:normal; overflow-wrap:normal }
tr:last-child td,th { border-bottom:none }
tbody tr:hover { background:#232323 }
td button { padding:6px 10px; min-height:32px }
td small { font-size:12px }
code { font-size:13px; letter-spacing:.03em }
summary { color:var(--hover) }
.win { padding:10px 0; min-width:210px; overflow-wrap:anywhere }
.win+.win { border-top:1px solid var(--line) }
.empty { color:var(--muted); text-align:center; padding:28px 12px; border-radius:12px; background:#222 }
.groups { gap:4px }
.groups a { color:var(--soft); padding:9px 13px; border-radius:9px; font-size:13px }
.groups a:hover { color:white }
.groups [aria-current] { background:#2c4238; color:#8addb5 }
.note { margin:14px 0 18px; color:var(--muted); font-size:13px }
input[type="search"] { min-width:210px; max-width:100% }
input::placeholder { color:#a6a6a6 }
dialog { padding:0; width:min(410px,92vw); color:white; background:var(--panel); border:1px solid #444; border-radius:18px }
.supply { display:grid; grid-template-columns:1fr 1fr; gap:9px 14px; border-top:1px solid var(--line); padding-top:12px }
.supply b,.supply span { grid-column:1/-1 }
.supply span { color:var(--muted); font-size:13px }
.supply input { width:100% }
dialog:has(#refill:not([hidden])),dialog:has(#stock:not([hidden])) { width:min(620px,94vw) }
#preview { max-height:32vh; overflow:auto; min-width:0 }
#preview summary { cursor:pointer; color:var(--accent); padding:6px 0 }
#preview td,#preview th { padding:8px 5px; white-space:normal }
#preview table { min-width:360px }
dialog::backdrop { background:rgba(0,0,0,.65) }
form,fieldset { display:grid; gap:18px; min-width:0; border:none; padding:0 }
form { padding:26px }
form .actions { justify-content:flex-end }
form label { display:grid; gap:7px }
form input { min-width:0; accent-color:var(--accent) }
.check { display:flex; align-items:center }
.check input { height:17px; width:17px; margin:0 }
#hint { color:var(--soft); overflow-wrap:anywhere }
@media(max-width:1040px) {
  .layout { grid-template-columns:1fr }
  aside { height:auto; position:static; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:18px; padding:20px 22px 12px; border-right:none; border-bottom:1px solid #2a2a2a }
  .brand { padding:0 }
  .identity { grid-column:2; grid-row:1; padding:0; border:none; text-align:right }
  .identity a,.identity small { margin:0; display:inline-block }
  .identity small { margin-right:8px }
  nav { grid-column:1/-1; flex-direction:row; overflow:auto; margin:0; scrollbar-width:thin }
  nav a { white-space:nowrap; padding:9px 12px }
  main { padding:24px 22px 36px }
}
@media(max-width:800px) {
  .summary { grid-template-columns:1fr }
  .distribution { justify-content:space-around }
  dl { flex:0 1 300px }
  .ring { max-width:170px }
  .stats a { padding:12px }
}
@media(max-width:580px) {
  aside { padding:16px 14px 10px; gap:12px }
  nav a { padding:9px 11px; font-size:13px }
  .identity { font-size:12px }
  .brand strong { font-size:22px }
  .brand span { font-size:12px }
  .brand strong span { font-size:inherit }
  main { padding:20px 12px }
  .heading,.period,.topline { gap:8px }
  .period { margin-top:6px; font-size:12px }
  .refresh span { display:none }
  .mobile-zone { display:inline }
  .summary { gap:12px; margin-bottom:12px }
  section { border-radius:14px; margin-bottom:12px }
  header { margin-bottom:20px }
  .title { margin-bottom:12px }
  h2 { font-size:17px }
  .stats a { font-size:12px }
  .ring { width:42% }
  .distribution { gap:14px }
  dl { min-width:124px }
  dl div { gap:5px; padding:8px 0 }
  dt { font-size:12px; gap:6px }
  input[type="search"] { width:100% }
}
@media(max-width:360px) {
  .distribution { flex-direction:column }
  dl { width:100%; flex-basis:auto }
  .stats a { overflow-wrap:anywhere }
  .heading { max-width:calc(100% - 50px); flex-wrap:wrap }
  h1 { font-size:21px }
}
`;

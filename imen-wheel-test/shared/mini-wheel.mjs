export function miniWheel(x, y, scale, seconds) {
  const wedges = Array.from({length: 8}, (_, i) =>
    `<path transform="rotate(${i * 45})" d="M0 0V-43A43 43 0 0 1 30.4 -30.4Z" fill="${i % 2 ? '#232323' : '#43B280'}"/>`
  ).join('');
  return `<style>
    @keyframes slowOrbit{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:no-preference){
      #inviteWheel{animation:slowOrbit ${seconds}s linear infinite}
    }
  </style>
  <g transform="translate(${x} ${y}) scale(${scale})">
    <g id="inviteWheel">
      <circle r="46" fill="#181818" stroke="#E3C170" stroke-width="2.5"/>
      <g stroke="#2A2A2A" stroke-width="1">${wedges}</g>
      <circle r="13" fill="#181818" stroke="#E3C170" stroke-width="2.2"/>
      <circle r="5" fill="#43B280"/>
    </g>
  </g>`;
}

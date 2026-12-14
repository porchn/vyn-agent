// Decorative paths stay behind the brand. No animation in the typing area.
const lines = Array.from({ length: 31 }, (_, i) => {
  const t = i / 30;
  return `M-15 ${118 + 62*t} C150 ${-80 + 418*t} 244 ${288 - 274*t} 468 128 S715 ${8 + 220*t} 839 ${115 + 24*t} S1014 ${304 - 300*t} 1115 ${88 + 58*t}`;
});

export default function Signal() {
  return (
    <div className="signal" aria-hidden>
      <svg viewBox="0 0 1100 260" preserveAspectRatio="none" fill="none">
        <defs>
          <linearGradient id="trace">
            <stop stopColor="#449efb" stopOpacity=".32"/>
            <stop offset=".17" stopColor="#43d2ff" stopOpacity=".82"/>
            <stop offset=".38" stopColor="#5495ff" stopOpacity=".08"/>
            <stop offset=".46" stopColor="#6795ff" stopOpacity="0"/>
            <stop offset=".54" stopColor="#667dff" stopOpacity="0"/>
            <stop offset=".72" stopColor="#7b8dff" stopOpacity=".36"/>
            <stop offset=".88" stopColor="#987bff" stopOpacity=".85"/>
            <stop offset="1" stopColor="#567cff" stopOpacity=".5"/>
          </linearGradient>
        </defs>
        {lines.map((d,i) => <path key={i} d={d} stroke="url(#trace)" strokeWidth={i % 10 ? .72 : 1}
          opacity={i % 10 ? .36 : .8} />)}
        {[[83,112],[198,82],[251,144],[314,124],[401,99],[708,124],[805,116],[903,145],[974,104],[1035,154]].map(([x,y],i) =>
          <g key={x} fill={i < 5 ? "#58ceff" : "#a091ff"}>
            <circle cx={x} cy={y} r={i%3 ? 4 : 7} opacity=".1"/>
            <circle cx={x} cy={y} r={i%3 ? 1.4 : 2.3}/>
          </g>)}
      </svg>
      <img src="/agent.svg" alt="" width="84" height="84" />
    </div>
  );
}

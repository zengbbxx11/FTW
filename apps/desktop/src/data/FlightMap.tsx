// Decorative artwork only. No location, customer or shipment data is used.
export function FlightMap() {
  return <svg aria-hidden="true" className="flight-map" viewBox="0 0 600 240">
    <defs>
      <pattern id="axis-dots" width="5" height="5" patternUnits="userSpaceOnUse">
        <circle cx="2.5" cy="2.5" r="1.3" fill="var(--ftw-ocean)" />
      </pattern>
      <clipPath id="axis-world"><circle cx="300" cy="258" r="244" /></clipPath>
    </defs>
    <g fill="none" stroke="var(--ftw-ocean)" clipPath="url(#axis-world)">
      <circle cx="300" cy="258" r="244" strokeWidth="2" />
      <g opacity=".38" strokeWidth=".8">
        {[60, 122, 175, 212, 236].map(rx => <ellipse key={rx} cx="300" cy="258" rx={rx} ry="244" />)}
        {[42, 72, 118, 175, 236].map(y => <path key={y} d={'M40 ' + (y - 24) + ' Q300 ' + (y + 58) + ' 560 ' + (y - 24)} />)}
      </g>
      <path stroke="none" fill="url(#axis-dots)" d="M107 127L129 101L138 108L144 91L176 81L192 75L191 64L236 46L252 47L252 62L273 54L288 55L302 46L325 43L331 34L363 44L368 35L386 32L408 39L440 63L426 62L451 90L460 117L470 145L454 141L471 166L465 202L446 211L456 244L445 263L421 236L436 294L421 275L396 218L374 215L342 281L316 231L269 205L250 204L260 226L203 256L185 178L175 147L157 127L154 110L140 117L134 115L116 133Z
          M65 201L95 150L135 137L177 172L203 260L230 258L193 310L183 372L170 425L145 420L110 361L91 277L61 246Z
          M148 84L180 62L162 83Z
          M152 76L167 67L162 74Z
          M483 153L467 99L489 131Z
          M447 296L491 262L486 317L465 330Z
          M460 382L514 334L519 351L533 319L515 373L487 414L484 405L446 424Z" />
      <path d="M158 85Q350 -20 467 163M177 89Q366 14 467 163M488 131Q516 85 467 163" stroke="currentColor" strokeWidth="1.8" />
      {[[158,85],[177,89],[488,131],[467,163]].map(([cx,cy]) => <g key={cx} fill="currentColor">
        <circle cx={cx} cy={cy} r="10" opacity=".18" />
        <circle cx={cx} cy={cy} r="5" stroke="var(--ftw-surface)" strokeWidth="2" />
      </g>)}
    </g>
  </svg>
}

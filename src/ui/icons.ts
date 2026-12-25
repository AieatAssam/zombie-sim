/** Pictograms in the manner of road signs: solid shapes, no outlines, readable at a glance. */
const svg = (body: string): string => `<svg viewBox="0 0 48 48" aria-hidden="true">${body}</svg>`;
const man = (x: number, y: number, s = 1): string => `<g transform="translate(${x} ${y}) scale(${s})"><circle cx="0" cy="-13" r="4.2"/><path d="M-5.5-7.5h11l2 11h-3.600l-1.200-6-.4 17h-3.400L0 5l-.9 9.500h-3.400l-.4-17-1.200 6h-3.600z"/></g>`;

export const ICON: Record<string, string> = {
  rifle: svg(`${man(13, 28, 1.15)}<path d="M22 20h17v-2.500h3V24h-9l-1.500 6h-4L29 24h-7z"/>`),
  flame: svg('<path d="M25 4c2 9 13 13 13 25a14 14 0 0 1-28 0c0-7 4-11 7-14 0 4 1.500 6 3.500 7C20 15 21 9 25 4zm-1 22c-3 4-6 6-6 10a6.500 6.500 0 0 0 13 0c0-4-4-6-7-10z" fill-rule="evenodd"/>'),
  medic: svg('<path d="M18 6h12v12h12v12H30v12H18V30H6V18h12z"/>'),
  barricade: svg('<path d="M4 13h40v13H4zM9 26h5v15H9zM34 26h5v15h-5z"/><path class="cut" d="M10 13h7l-7 13H4v-1.500zM24 13h7l-7 13h-7zM38 13h6v2l-6 11h-7z"/>'),
  siren: svg('<path d="M6 19h8l14-10v30L14 29H6z"/><path d="M33 16a11 11 0 0 1 0 16l-2.500-3a7 7 0 0 0 0-10zM38 10a19 19 0 0 1 0 28l-2.500-3a15 15 0 0 0 0-22z"/>'),
  strike: svg('<path d="M24 3l4 13 14 9v5l-14-4-1.500 11 5 4v3L24 42l-7.500 2v-3l5-4L20 26 6 30v-5l14-9z"/>'),
  evac: svg('<path d="M5 8h38v4H26v4h6c6 0 10 6 11 12H27l-4 6H13c-2 0-4-1-5-4l-3-9H1v-6h13l8-1v-4H5zM30 20v5h8c-1-3-3-5-6-5zM12 37h24v4H12z" fill-rule="evenodd"/>'),
  infect: svg('<circle cx="24" cy="24" r="10"/><g stroke="currentColor" stroke-width="4" stroke-linecap="round"><path d="M24 14V5M24 34v9M14 24H5M34 24h9M17 17l-6-6M31 31l6 6M31 17l6-6M17 31l-6 6"/></g><circle class="cut" cx="21" cy="22" r="2.600"/><circle class="cut" cx="28" cy="27" r="2"/>'),
  howl: svg('<path d="M8 24a16 16 0 0 1 32 0v8l-6 3v6H14v-6l-6-3z"/><circle class="cut" cx="17" cy="23" r="4"/><circle class="cut" cx="31" cy="23" r="4"/><ellipse class="cut" cx="24" cy="34" rx="4" ry="5"/>'),
  runners: svg('<circle cx="31" cy="8" r="5"/><path d="M15 16l12-2 6 5 7 1v4l-9-1-3-2-3 8 7 6-2 12h-4l1-10-8-6-5 8H5v-4h7l7-15-5 1-3 6-4-2z"/>'),
  brute: svg('<circle cx="24" cy="9" r="6"/><path d="M12 15h24l8 9-3 14h-5l1-12-3-2v20h-7V34h-6v10h-7V24l-3 2 1 12H7L4 24z"/>'),
  screamer: svg('<path d="M12 22a12 12 0 0 1 24 0v12a12 12 0 0 1-24 0z"/><ellipse class="cut" cx="24" cy="33" rx="5.500" ry="8"/><circle class="cut" cx="19" cy="20" r="2.400"/><circle class="cut" cx="29" cy="20" r="2.400"/><path d="M2 20l6 3v3l-6-1zM46 20l-6 3v3l6-1zM3 34l6-3v3l-6 3zM45 34l-6-3v3l6 3z"/>'),
  blackout: svg('<path d="M27 3L10 27h11l-3 18 20-26H26z"/><path class="cut" d="M5 9l4-4 34 34-4 4z"/>'),
  lock: svg('<path d="M13 21v-5a11 11 0 0 1 22 0v5h4v22H9V21zm5 0h12v-5a6 6 0 0 0-12 0z" fill-rule="evenodd"/>'),
  pause: svg('<path d="M12 8h9v32h-9zM27 8h9v32h-9z"/>'), play: svg('<path d="M13 6l27 18-27 18z"/>'),
  sound: svg('<path d="M5 18h9l13-10v32L14 30H5z"/><path d="M32 17a10 10 0 0 1 0 14l3 3a14 14 0 0 0 0-20z"/>'), mute: svg('<path d="M5 18h9l13-10v32L14 30H5z"/><path d="M31 18l3-3 5 5 5-5 3 3-5 5 5 5-3 3-5-5-5 5-3-3 5-5z"/>'),
  menu: svg('<path d="M7 10h34v6H7zM7 21h34v6H7zM7 32h34v6H7z"/>'),
};

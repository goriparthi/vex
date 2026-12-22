// Inline SVG icons. Stroked with currentColor so they inherit text colour, and sized by
// the caller.

const SVG = 'http://www.w3.org/2000/svg';

const PATHS = {
  info: ['M12 3a9 9 0 100 18 9 9 0 000-18', 'M12 11.5v4.5', 'M12 8h.01'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M12 2v2', 'M12 20v2', 'M2 12h2',
        'M20 12h2', 'M5 5l1.5 1.5', 'M17.5 17.5L19 19', 'M19 5l-1.5 1.5', 'M6.5 17.5L5 19'],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5'],
  auto: ['M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9', 'M12 3v18', 'M12 3a9 9 0 0 1 0 18']
};

/** Returns an <svg> element. size in px, stroke width scales a little with size. */
export function icon(name, size = 20) {
  const paths = PATHS[name];
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', size <= 16 ? '2' : '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  for (const d of paths) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

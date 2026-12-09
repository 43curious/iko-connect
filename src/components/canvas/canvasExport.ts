/** A standalone copy of the canvas: the whole scene, without editing handles, with text styles inlined. */
export function cloneForExport(current: SVGSVGElement) {
  const clone = current.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('.route-edit-handles, .cable-reconnect-handles, .cable-reconnect-preview, .cable-selection-box').forEach(element => element.remove());
  const scene = current.querySelector<SVGGElement>('[data-canvas-scene]')!, box = scene.getBBox();
  clone.querySelector('[data-canvas-scene]')?.removeAttribute('transform');
  const x = box.x - 32, y = box.y - 32, width = Math.max(200, box.width + 64), height = Math.max(200, box.height + 64);
  clone.setAttribute('viewBox', `${x} ${y} ${width} ${height}`); clone.setAttribute('width', String(width)); clone.setAttribute('height', String(height));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const background = clone.querySelector(':scope > rect');
  if (background) { background.setAttribute('x', String(x)); background.setAttribute('y', String(y)); background.setAttribute('width', String(width)); background.setAttribute('height', String(height)); }
  // Export text styling explicitly; the standalone file has no application stylesheet.
  const originals = current.querySelectorAll('text'), copies = clone.querySelectorAll('text');
  copies.forEach((text, index) => { const style = getComputedStyle(originals[index]); for (const property of ['font-family', 'font-size', 'font-weight', 'fill']) text.style.setProperty(property, style.getPropertyValue(property)); });
  return clone;
}

/** Downloads the diagram as SVG, or prints it (save as PDF) from a hidden frame. */
export function exportDiagram(svg: SVGSVGElement, title: string, format: 'svg' | 'pdf') {
  const heading = document.createElementNS('http://www.w3.org/2000/svg', 'title'); heading.textContent = title; svg.prepend(heading);
  const markup = new XMLSerializer().serializeToString(svg);
  const name = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'diagram';
  if (format === 'svg') {
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' })); link.download = `${name}.svg`;
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return;
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  const escapedName = name.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
  frame.srcdoc = `<!doctype html><title>${escapedName}</title><style>@page{margin:10mm}html,body{margin:0}svg{display:block;width:100%;height:auto;max-height:100vh}</style>${markup}`;
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000); };
  document.body.append(frame);
}

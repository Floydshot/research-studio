(() => {
  'use strict';

  const encoder = new TextEncoder();
  const encode = text => encoder.encode(text);
  const fields = ['Ticker', 'Kennzahl', 'Datum', 'Periode', 'Wert', 'Einheit', 'Währung', 'Typ'];
  const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);

  function datasetVisible(chart, index) {
    return typeof chart.isDatasetVisible === 'function'
      ? chart.isDatasetVisible(index)
      : chart.data.datasets[index].hidden !== true;
  }

  function exportedSeries(series, charts) {
    const visibility = new Map();
    for (const chart of charts) for (const [index, dataset] of (chart.data?.datasets ?? []).entries()) {
      if (!visibility.has(dataset.label)) visibility.set(dataset.label, []);
      visibility.get(dataset.label).push(datasetVisible(chart, index));
    }
    return series.filter(item => visibility.get(item.label)?.shift() !== false).map(item => ({
      ticker: item.ticker,
      label: item.label,
      unit: item.unit,
      currency: item.currency,
      estimate: Boolean(item.estimate),
      points: item.points.map(({ date, label, value }) => ({ date, label, value }))
    }));
  }

  function tableRows(series) {
    return [fields, ...series.flatMap(item => item.points.map(point => [
      item.ticker, item.label, point.date, point.label, point.value, item.unit, item.currency,
      item.estimate ? 'Ausblick' : 'Historisch'
    ]))];
  }

  function csv(rows) {
    const quote = value => {
      const text = String(value ?? '');
      const safe = typeof value === 'string' && /^\s*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    return new Blob(['\ufeff', rows.map(row => row.map(quote).join(';')).join('\r\n')], {type:'text/csv;charset=utf-8'});
  }

  // XLSX packages are ZIP archives with CRC-32 checksums for each member.
  const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
    for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
    return index;
  });

  function crc32(bytes) {
    let checksum = 0xffffffff;
    for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 0xff];
    return (checksum ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const entries = [];
    const directory = [];
    let offset = 0;
    let directoryLength = 0;
    for (const [path, content] of files) {
      const name = encode(path);
      const payload = encode(content);
      const hash = crc32(payload);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, hash, true);
      local.setUint32(18, payload.length, true);
      local.setUint32(22, payload.length, true);
      local.setUint16(26, name.length, true);
      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(8, 0x0800, true);
      central.setUint16(14, 0x21, true);
      central.setUint32(16, hash, true);
      central.setUint32(20, payload.length, true);
      central.setUint32(24, payload.length, true);
      central.setUint16(28, name.length, true);
      central.setUint32(42, offset, true);
      entries.push(local.buffer, name, payload);
      directory.push(central.buffer, name);
      offset += local.byteLength + name.length + payload.length;
      directoryLength += central.byteLength + name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directoryLength, true);
    end.setUint32(16, offset, true);
    return new Blob([...entries, ...directory, end.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function xlsx(rows) {
    const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
    const cell = value => Number.isFinite(value)
      ? '<c><v>' + value + '</v></c>'
      : '<c t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
    const xmlRows = rows.map(row => '<row>' + row.map(cell).join('') + '</row>').join('');
    return zip([
      ['[Content_Types].xml', `<Types xmlns="${types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
      ['_rels/.rels', `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<workbook xmlns="${sheet}" xmlns:r="${office}"><sheets><sheet name="Chartdaten" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ['xl/worksheets/sheet1.xml', `<worksheet xmlns="${sheet}"><sheetData>${xmlRows}</sheetData></worksheet>`]
    ]);
  }

  function chartTitle(chart, index, title) {
    const configured = chart.options?.plugins?.title?.text;
    if (Array.isArray(configured)) return configured.join(' · ');
    if (typeof configured === 'string' && configured) return configured;
    const label = chart.canvas.getAttribute?.('aria-label')?.replace(/\.\s*Pfeiltasten.*$/, '');
    return label || (index === 0 ? title : 'Chart ' + (index + 1));
  }

  const fontFamily = '"Google Sans", system-ui, sans-serif';

  function compose(charts, { title, background, foreground }) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Das Diagramm kann nicht gerendert werden.');
    const width = Math.min(1400, Math.max(860, ...charts.map(chart => chart.width || chart.canvas.width)));
    const padding = 28;
    const area = width - 2 * padding;
    const legendFont = '15px ' + fontFamily;
    let height = 72;
    context.font = legendFont;
    const panels = charts.map((chart, index) => {
      let x = padding;
      let y = height + 27;
      const legend = [];
      for (const [datasetIndex, dataset] of (chart.data?.datasets ?? []).entries()) {
        if (!datasetVisible(chart, datasetIndex)) continue;
        const label = String(dataset.label ?? '');
        const labelWidth = Math.min(area - 48, context.measureText(label).width);
        if (x + labelWidth + 34 > width - padding) {
          x = padding;
          y += 24;
        }
        legend.push({ x, y, label, labelWidth, dataset });
        x += labelWidth + 46;
      }
      const ratio = chart.canvas.width / chart.canvas.height;
      const plotHeight = Math.min(620, area / ratio);
      const plotWidth = plotHeight * ratio;
      const panel = { chart, title: chartTitle(chart, index, title), legend, headingY: height,
        chartY: legend.length ? y + 15 : height + 16, plotWidth, plotHeight };
      height = panel.chartY + plotHeight + padding;
      return panel;
    });
    const scale = Math.min(2, 8192 / width, 8192 / height, Math.sqrt(24_000_000 / (width * height)));
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    context.scale(scale, scale);
    context.fillStyle = '#ffffff';
    context.fillStyle = background || '#ffffff';
    context.fillRect(0, 0, width + 1, height + 1);
    const textColor = foreground || '#15212a';
    context.fillStyle = textColor;
    context.font = '600 27px ' + fontFamily;
    context.fillText(title, padding, 43, area);
    for (const panel of panels) {
      context.fillStyle = textColor;
      context.font = '600 18px ' + fontFamily;
      context.fillText(panel.title, padding, panel.headingY, area);
      context.font = legendFont;
      for (const { x, y, label, labelWidth, dataset } of panel.legend) {
        context.save();
        context.strokeStyle = typeof dataset.borderColor === 'string' ? dataset.borderColor
          : typeof dataset.backgroundColor === 'string' ? dataset.backgroundColor : textColor;
        context.lineWidth = 3;
        context.setLineDash(dataset.borderDash ?? []);
        context.beginPath();
        context.moveTo(x, y - 5);
        context.lineTo(x + 19, y - 5);
        context.stroke();
        context.restore();
        context.fillText(label, x + 26, y, labelWidth || undefined);
      }
      context.drawImage(panel.chart.canvas, (width - panel.plotWidth) / 2, panel.chartY, panel.plotWidth, panel.plotHeight);
    }
    return canvas;
  }

  function bitmap(canvas, type) {
    return new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Das Bild konnte nicht exportiert werden.')),
      type, 0.96
    ));
  }

  async function pdf(charts, options) {
    const objects = [
      ['<< /Type /Catalog /Pages 2 0 R >>'],
      [`<< /Type /Pages /Count ${charts.length} /Kids [${charts.map((_, index) => (index * 3 + 3) + ' 0 R').join(' ')}] >>`]
    ];
    for (const chart of charts) {
      const canvas = compose([chart], options);
      const image = new Uint8Array(await (await bitmap(canvas, 'image/jpeg')).arrayBuffer());
      const scale = Math.min(842 / canvas.width, 760 / canvas.height);
      const width = (canvas.width * scale).toFixed(2);
      const height = (canvas.height * scale).toFixed(2);
      const resource = objects.length + 2;
      const stream = encode(`q\n${width} 0 0 ${height} 0 0 cm\n/Chart Do\nQ\n`);
      objects.push(
        [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Chart ${resource} 0 R >> >> /Contents ${resource + 1} 0 R >>`],
        [`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`, image, '\nendstream'],
        [`<< /Length ${stream.length} >>\nstream\n`, stream, 'endstream']
      );
    }
    const parts = [encode('%PDF-1.4\n%âãÏÓ\n')];
    const offsets = ['0000000000 65535 f \n'];
    let position = parts[0].length;
    objects.forEach((object, index) => {
      const blocks = [`${index + 1} 0 obj\n`, ...object, '\nendobj\n']
        .map(part => typeof part === 'string' ? encode(part) : part);
      offsets.push(String(position).padStart(10, '0') + ' 00000 n \n');
      parts.push(...blocks);
      position += blocks.reduce((sum, block) => sum + block.length, 0);
    });
    parts.push(`xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`);
    return new Blob(parts, {type:'application/pdf'});
  }

  async function download(format, { series = [], charts = [], ticker, name, background, foreground }) {
    format = String(format).toLowerCase();
    if (format === 'jpg') format = 'jpeg';
    const title = [name || ticker, name && ticker && name !== ticker ? ticker : null].filter(Boolean).join(' · ') || 'Treehouse Capital';
    const data = exportedSeries(series, charts);
    let blob;
    if (format === 'csv') blob = csv(tableRows(data));
    else if (format === 'xlsx') blob = xlsx(tableRows(data));
    else if (format === 'json') blob = new Blob([JSON.stringify({ ticker, name, series: data }, null, 2)], {type:'application/json'});
    else if (['png', 'jpeg', 'svg', 'pdf'].includes(format)) {
      const panels = charts.filter(chart => chart.canvas?.width > 0 && chart.canvas.height > 0);
      if (!panels.length) throw new Error('Für den Export ist kein Diagramm verfügbar.');
      const options = {title,background,foreground};
      if (format === 'pdf') blob = await pdf(panels, options);
      else {
        const canvas = compose(panels, options);
        if (format === 'svg') {
          const detail = panels.map((chart, index) => chartTitle(chart, index, title)).join(' · ');
          const description = [detail, ...data.map(item => item.label)].filter(Boolean).join(' · ');
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${canvas.width} ${canvas.height}" role="img"><title>${xml(title)}</title><desc>${xml(description)}</desc><image width="${canvas.width}" height="${canvas.height}" href="${canvas.toDataURL('image/png')}"/></svg>`;
          blob = new Blob([svg], {type:'image/svg+xml;charset=utf-8'});
        } else blob = await bitmap(canvas, 'image/' + format);
      }
    } else throw new Error('Unbekanntes Exportformat.');

    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = (String(ticker ?? '').replace(/[^a-zA-Z0-9._-]/g, '-') || 'treehouse') + '-charting.' + format;
    document.body.append(link);
    try { link.click(); }
    finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30_000);
    }
  }

  window.TreehouseResearchChartExport = Object.freeze({download});
})();

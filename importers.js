const zlib = require('node:zlib');

function decodeXmlEntities(text) {
    return String(text || '')
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function stripTags(html) {
    return decodeXmlEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function parseZipEntries(buffer) {
    let eocdOffset = -1;
    const minOffset = Math.max(0, buffer.length - 65557);
    for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
        if (buffer.readUInt32LE(offset) === 0x06054b50) {
            eocdOffset = offset;
            break;
        }
    }
    if (eocdOffset < 0) {
        throw new Error('The Excel (.xlsx) file appears to be corrupted or not a valid ZIP archive.');
    }

    const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
    const entries = new Map();
    let pos = cdOffset;

    for (let index = 0; index < totalEntries && pos + 46 <= buffer.length; index += 1) {
        if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
        const compressionMethod = buffer.readUInt16LE(pos + 10);
        const compressedSize = buffer.readUInt32LE(pos + 20);
        const fileNameLen = buffer.readUInt16LE(pos + 28);
        const extraLen = buffer.readUInt16LE(pos + 30);
        const commentLen = buffer.readUInt16LE(pos + 32);
        const localHeaderOffset = buffer.readUInt32LE(pos + 42);
        const fileName = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen);
        pos += 46 + fileNameLen + extraLen + commentLen;

        if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
            continue;
        }
        const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
        const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const compressedData = buffer.subarray(dataStart, dataStart + compressedSize);

        let content = null;
        if (compressionMethod === 0) content = compressedData;
        else if (compressionMethod === 8) content = zlib.inflateRawSync(compressedData);
        if (content) entries.set(fileName, content);
    }

    return entries;
}

function colLettersToIndex(ref) {
    const match = String(ref || '').match(/^([A-Za-z]+)/);
    if (!match) return -1;
    const letters = match[1].toUpperCase();
    let index = 0;
    for (let i = 0; i < letters.length; i += 1) {
        index = index * 26 + (letters.charCodeAt(i) - 64);
    }
    return index - 1;
}

function parseSharedStrings(xmlText) {
    if (!xmlText) return [];
    const strings = [];
    const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let siMatch;
    while ((siMatch = siRegex.exec(xmlText)) !== null) {
        const cleaned = siMatch[1].replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '');
        let value = '';
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch;
        while ((tMatch = tRegex.exec(cleaned)) !== null) {
            value += decodeXmlEntities(tMatch[1]);
        }
        strings.push(value);
    }
    return strings;
}

function parseAttributes(attrText) {
    const attrs = {};
    const regex = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
    let match;
    while ((match = regex.exec(attrText)) !== null) {
        attrs[match[1]] = decodeXmlEntities(match[2]);
    }
    return attrs;
}

function parseWorksheetXml(xmlText, sharedStrings) {
    const rows = [];
    const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
    let rowMatch;

    while ((rowMatch = rowRegex.exec(xmlText)) !== null) {
        const rowAttrs = parseAttributes(rowMatch[1]);
        const rowIndex = rowAttrs.r ? Math.max(0, Number(rowAttrs.r) - 1) : rows.length;
        const cells = [];
        const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
        let cellMatch;

        while ((cellMatch = cellRegex.exec(rowMatch[2])) !== null) {
            const attrs = parseAttributes(cellMatch[1]);
            const body = cellMatch[2] || '';
            const colIndex = attrs.r ? colLettersToIndex(attrs.r) : cells.length;
            if (colIndex < 0) continue;

            let value = '';
            const type = attrs.t || 'n';
            if (type === 's') {
                const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
                const idx = vMatch ? Number(vMatch[1].trim()) : -1;
                value = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
            } else if (type === 'inlineStr') {
                const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
                let tMatch;
                while ((tMatch = tRegex.exec(body)) !== null) {
                    value += decodeXmlEntities(tMatch[1]);
                }
            } else if (type === 'b') {
                const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
                value = vMatch && vMatch[1].trim() === '1' ? 'TRUE' : 'FALSE';
            } else {
                const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
                value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
            }

            cells[colIndex] = String(value ?? '').trim();
        }

        const normalized = Array.from({ length: cells.length }, (_v, idx) => cells[idx] ?? '');
        if (normalized.some((cell) => cell !== '')) {
            rows[rowIndex] = normalized;
        }
    }

    return rows.filter((row) => Array.isArray(row) && row.some((cell) => cell !== ''));
}

function normalizeZipPath(target) {
    const clean = String(target || '').replace(/^\/+/, '');
    return clean.startsWith('xl/') ? clean : `xl/${clean.replace(/^\.\//, '')}`;
}

function parseXlsxBuffer(buffer) {
    const entries = parseZipEntries(buffer);
    const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
    const sharedStrings = parseSharedStrings(sharedXml);

    const workbookXml = entries.get('xl/workbook.xml')?.toString('utf8') || '';
    const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
    const relMap = new Map();

    const relRegex = /<Relationship\b([^>]*)\/?>/g;
    let relMatch;
    while ((relMatch = relRegex.exec(relsXml)) !== null) {
        const attrs = parseAttributes(relMatch[1]);
        if (attrs.Id && attrs.Target) {
            relMap.set(attrs.Id, normalizeZipPath(attrs.Target));
        }
    }

    const sheets = [];
    const sheetRegex = /<sheet\b([^>]*)\/?>/g;
    let sheetMatch;
    while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
        const attrs = parseAttributes(sheetMatch[1]);
        const rId = attrs['r:id'] || attrs.id;
        const target = rId ? relMap.get(rId) : null;
        if (target && entries.has(target)) {
            const rows = parseWorksheetXml(entries.get(target).toString('utf8'), sharedStrings);
            sheets.push({ name: attrs.name || `Sheet ${sheets.length + 1}`, rows });
        }
    }

    if (sheets.length === 0) {
        const sheetPaths = [...entries.keys()]
            .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        for (const sheetPath of sheetPaths) {
            const rows = parseWorksheetXml(entries.get(sheetPath).toString('utf8'), sharedStrings);
            sheets.push({ name: `Sheet ${sheets.length + 1}`, rows });
        }
    }

    if (sheets.length === 0) {
        throw new Error('No worksheets found inside the Excel (.xlsx) file.');
    }

    return sheets;
}

function readOle2Stream(buffer, startSector, size, fat, miniFat, miniStream, sectorSize, miniSectorSize, miniCutoff) {
    const useMini = size < miniCutoff && miniStream;
    const stepSize = useMini ? miniSectorSize : sectorSize;
    const table = useMini ? miniFat : fat;
    const source = useMini ? miniStream : buffer;
    const chunks = [];
    let sector = startSector;
    let remaining = size;
    const visited = new Set();

    while (sector >= 0 && sector < 0xFFFFFFFA && remaining > 0 && !visited.has(sector)) {
        visited.add(sector);
        const offset = useMini ? sector * stepSize : (sector + 1) * stepSize;
        if (offset < 0 || offset >= source.length) break;
        const toCopy = Math.min(stepSize, remaining, source.length - offset);
        chunks.push(source.subarray(offset, offset + toCopy));
        remaining -= toCopy;
        sector = table[sector] ?? 0xFFFFFFFE;
    }

    return Buffer.concat(chunks);
}

function parseOle2WorkbookStream(buffer) {
    const sectorSize = 1 << buffer.readUInt16LE(30);
    const miniSectorSize = 1 << buffer.readUInt16LE(32);
    const firstDirSector = buffer.readInt32LE(48);
    const miniCutoff = buffer.readUInt32LE(56);
    const firstMiniFatSector = buffer.readInt32LE(60);
    const numMiniFatSectors = buffer.readUInt32LE(64);
    const firstDifatSector = buffer.readInt32LE(68);
    const numDifatSectors = buffer.readUInt32LE(72);

    const fatSectors = [];
    for (let i = 0; i < 109; i += 1) {
        const sec = buffer.readInt32LE(76 + i * 4);
        if (sec >= 0) fatSectors.push(sec);
    }

    let difatSec = firstDifatSector;
    for (let d = 0; d < numDifatSectors && difatSec >= 0 && difatSec < 0xFFFFFFFA; d += 1) {
        const offset = (difatSec + 1) * sectorSize;
        const perSector = (sectorSize / 4) - 1;
        for (let i = 0; i < perSector; i += 1) {
            const sec = buffer.readInt32LE(offset + i * 4);
            if (sec >= 0) fatSectors.push(sec);
        }
        difatSec = buffer.readInt32LE(offset + perSector * 4);
    }

    const fat = [];
    for (const sec of fatSectors) {
        const offset = (sec + 1) * sectorSize;
        if (offset + sectorSize > buffer.length) continue;
        for (let i = 0; i < sectorSize; i += 4) {
            fat.push(buffer.readInt32LE(offset + i));
        }
    }

    const dirChunks = [];
    let dirSec = firstDirSector;
    const seenDir = new Set();
    while (dirSec >= 0 && dirSec < 0xFFFFFFFA && !seenDir.has(dirSec)) {
        seenDir.add(dirSec);
        const offset = (dirSec + 1) * sectorSize;
        if (offset + sectorSize <= buffer.length) dirChunks.push(buffer.subarray(offset, offset + sectorSize));
        dirSec = fat[dirSec] ?? 0xFFFFFFFE;
    }
    const dirBuffer = Buffer.concat(dirChunks);

    const miniFat = [];
    let mfSec = firstMiniFatSector;
    for (let i = 0; i < numMiniFatSectors && mfSec >= 0 && mfSec < 0xFFFFFFFA; i += 1) {
        const offset = (mfSec + 1) * sectorSize;
        if (offset + sectorSize <= buffer.length) {
            for (let j = 0; j < sectorSize; j += 4) {
                miniFat.push(buffer.readInt32LE(offset + j));
            }
        }
        mfSec = fat[mfSec] ?? 0xFFFFFFFE;
    }

    let rootEntry = null;
    let workbookEntry = null;
    for (let pos = 0; pos + 128 <= dirBuffer.length; pos += 128) {
        const nameLen = dirBuffer.readUInt16LE(pos + 64);
        const entryType = dirBuffer.readUInt8(pos + 66);
        if (entryType === 0 || nameLen < 2) continue;
        const name = dirBuffer.toString('utf16le', pos, pos + Math.min(64, nameLen - 2)).replace(/\0+$/, '');
        const startSector = dirBuffer.readInt32LE(pos + 116);
        const streamSize = dirBuffer.readUInt32LE(pos + 120);
        if (entryType === 5) rootEntry = { startSector, streamSize };
        if (entryType === 2 && /^(workbook|book)$/i.test(name)) {
            workbookEntry = { name, startSector, streamSize };
        }
    }

    if (!workbookEntry) {
        throw new Error('Could not find a Workbook stream in the .xls file.');
    }

    const miniStream = rootEntry && rootEntry.streamSize > 0
        ? readOle2Stream(buffer, rootEntry.startSector, rootEntry.streamSize, fat, [], null, sectorSize, miniSectorSize, Infinity)
        : null;

    return readOle2Stream(
        buffer,
        workbookEntry.startSector,
        workbookEntry.streamSize,
        fat,
        miniFat,
        miniStream,
        sectorSize,
        miniSectorSize,
        miniCutoff
    );
}

function decodeRkValue(rk) {
    const isDiv100 = (rk & 0x01) !== 0;
    const isInt = (rk & 0x02) !== 0;
    let num;
    if (isInt) {
        num = rk >> 2;
    } else {
        const buf = Buffer.alloc(8);
        buf.writeInt32LE(0, 0);
        buf.writeInt32LE(rk & ~0x03, 4);
        num = buf.readDoubleLE(0);
    }
    return isDiv100 ? num / 100 : num;
}

function readBiff8String(chunks, state, lengthBytes = 2) {
    const readByte = () => {
        while (state.chunkIdx < chunks.length && state.pos >= chunks[state.chunkIdx].length) {
            state.chunkIdx += 1;
            state.pos = 0;
            state.continued = true;
        }
        if (state.chunkIdx >= chunks.length) return 0;
        const byte = chunks[state.chunkIdx][state.pos];
        state.pos += 1;
        return byte;
    };

    const readUInt16 = () => readByte() | (readByte() << 8);
    const charCount = lengthBytes === 1 ? readByte() : readUInt16();
    let flags = readByte();
    let isUnicode = (flags & 0x01) !== 0;
    const hasAsian = (flags & 0x04) !== 0;
    const hasRich = (flags & 0x08) !== 0;
    const richRuns = hasRich ? readUInt16() : 0;
    const asianSize = hasAsian ? (readUInt16() | (readUInt16() << 16)) : 0;

    let charsRead = 0;
    let out = '';
    while (charsRead < charCount && state.chunkIdx < chunks.length) {
        if (state.pos >= chunks[state.chunkIdx].length) {
            state.chunkIdx += 1;
            state.pos = 0;
            if (state.chunkIdx >= chunks.length) break;
            const contFlag = chunks[state.chunkIdx][state.pos];
            state.pos += 1;
            isUnicode = (contFlag & 0x01) !== 0;
        }
        if (isUnicode) {
            const code = readUInt16();
            out += String.fromCharCode(code);
        } else {
            out += String.fromCharCode(readByte());
        }
        charsRead += 1;
    }

    let extraBytes = richRuns * 4 + asianSize;
    while (extraBytes > 0 && state.chunkIdx < chunks.length) {
        readByte();
        extraBytes -= 1;
    }

    return out;
}

function parseBiff8Records(stream) {
    const records = [];
    let pos = 0;
    while (pos + 4 <= stream.length) {
        const opcode = stream.readUInt16LE(pos);
        const len = stream.readUInt16LE(pos + 2);
        pos += 4;
        if (pos + len > stream.length) break;
        records.push({ opcode, offset: pos - 4, data: stream.subarray(pos, pos + len) });
        pos += len;
    }
    return records;
}

function parseBiff8Workbook(stream) {
    const records = parseBiff8Records(stream);
    const sst = [];
    const boundSheets = [];

    for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        if (rec.opcode === 0x0085 && rec.data.length >= 8) {
            const offset = rec.data.readUInt32LE(0);
            const nameLen = rec.data.readUInt8(6);
            const flags = rec.data.readUInt8(7);
            const isUnicode = (flags & 0x01) !== 0;
            const name = isUnicode
                ? rec.data.toString('utf16le', 8, 8 + nameLen * 2)
                : rec.data.toString('latin1', 8, 8 + nameLen);
            boundSheets.push({ name: name.trim(), offset });
        } else if (rec.opcode === 0x00FC && rec.data.length >= 8) {
            const uniqueCount = rec.data.readUInt32LE(4);
            const chunks = [rec.data.subarray(8)];
            while (i + 1 < records.length && records[i + 1].opcode === 0x003C) {
                i += 1;
                chunks.push(records[i].data);
            }
            const readerState = { chunkIdx: 0, pos: 0 };
            for (let s = 0; s < uniqueCount; s += 1) {
                sst.push(readBiff8String(chunks, readerState, 2));
            }
        }
    }

    const sheets = [];
    for (let s = 0; s < boundSheets.length; s += 1) {
        const sheetInfo = boundSheets[s];
        const nextOffset = s + 1 < boundSheets.length ? boundSheets[s + 1].offset : stream.length;
        const rows = [];

        for (const rec of records) {
            if (rec.offset < sheetInfo.offset || rec.offset >= nextOffset) continue;
            const d = rec.data;
            if (rec.opcode === 0x00FD && d.length >= 10) {
                const r = d.readUInt16LE(0);
                const c = d.readUInt16LE(2);
                const sstIdx = d.readUInt32LE(6);
                rows[r] = rows[r] || [];
                rows[r][c] = String(sst[sstIdx] ?? '').trim();
            } else if ((rec.opcode === 0x0204 || rec.opcode === 0x00D6) && d.length >= 8) {
                const r = d.readUInt16LE(0);
                const c = d.readUInt16LE(2);
                const value = readBiff8String([d.subarray(6)], { chunkIdx: 0, pos: 0 }, 2);
                rows[r] = rows[r] || [];
                rows[r][c] = value.trim();
            } else if (rec.opcode === 0x0203 && d.length >= 14) {
                const r = d.readUInt16LE(0);
                const c = d.readUInt16LE(2);
                const num = d.readDoubleLE(6);
                rows[r] = rows[r] || [];
                rows[r][c] = String(num);
            } else if (rec.opcode === 0x027E && d.length >= 10) {
                const r = d.readUInt16LE(0);
                const c = d.readUInt16LE(2);
                const num = decodeRkValue(d.readInt32LE(6));
                rows[r] = rows[r] || [];
                rows[r][c] = String(num);
            } else if (rec.opcode === 0x00BD && d.length >= 6) {
                const r = d.readUInt16LE(0);
                const firstCol = d.readUInt16LE(2);
                const count = (d.length - 6) / 6;
                rows[r] = rows[r] || [];
                for (let k = 0; k < count; k += 1) {
                    const rk = d.readInt32LE(4 + k * 6 + 2);
                    rows[r][firstCol + k] = String(decodeRkValue(rk));
                }
            } else if (rec.opcode === 0x0205 && d.length >= 8) {
                const r = d.readUInt16LE(0);
                const c = d.readUInt16LE(2);
                const val = d.readUInt8(6);
                const isErr = d.readUInt8(7);
                rows[r] = rows[r] || [];
                rows[r][c] = isErr ? '' : (val ? 'TRUE' : 'FALSE');
            }
        }

        const cleanRows = rows
            .filter((row) => Array.isArray(row))
            .map((row) => Array.from({ length: row.length }, (_v, idx) => row[idx] ?? ''))
            .filter((row) => row.some((cell) => cell !== ''));
        sheets.push({ name: sheetInfo.name || `Sheet ${s + 1}`, rows: cleanRows });
    }

    if (sheets.length === 0) {
        throw new Error('No worksheets found inside the .xls workbook.');
    }
    return sheets;
}

function parseXmlSpreadsheetOrHtml(text) {
    if (/<Worksheet\b/i.test(text) && /<Row\b/i.test(text)) {
        const sheets = [];
        const wsRegex = /<Worksheet\b([^>]*)>([\s\S]*?)<\/Worksheet>/gi;
        let wsMatch;
        while ((wsMatch = wsRegex.exec(text)) !== null) {
            const attrs = parseAttributes(wsMatch[1]);
            const rows = [];
            const rowRegex = /<Row\b[^>]*>([\s\S]*?)<\/Row>/gi;
            let rowMatch;
            while ((rowMatch = rowRegex.exec(wsMatch[2])) !== null) {
                const cells = [];
                const cellRegex = /<Cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/Cell>)/gi;
                let cellMatch;
                while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
                    const cAttrs = parseAttributes(cellMatch[1]);
                    const idxAttr = cAttrs['ss:Index'] || cAttrs.Index;
                    const targetIdx = idxAttr ? Math.max(0, Number(idxAttr) - 1) : cells.length;
                    const dataMatch = (cellMatch[2] || '').match(/<Data\b[^>]*>([\s\S]*?)<\/Data>/i);
                    cells[targetIdx] = dataMatch ? decodeXmlEntities(dataMatch[1]).trim() : '';
                }
                const normalized = Array.from({ length: cells.length }, (_v, idx) => cells[idx] ?? '');
                if (normalized.some((cell) => cell !== '')) rows.push(normalized);
            }
            sheets.push({ name: attrs['ss:Name'] || attrs.Name || `Sheet ${sheets.length + 1}`, rows });
        }
        if (sheets.length > 0) return sheets;
    }

    if (/<tr\b/i.test(text)) {
        const rows = [];
        const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
        let trMatch;
        while ((trMatch = trRegex.exec(text)) !== null) {
            const cells = [];
            const tdRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
            let tdMatch;
            while ((tdMatch = tdRegex.exec(trMatch[1])) !== null) {
                cells.push(stripTags(tdMatch[1]));
            }
            if (cells.some((cell) => cell !== '')) rows.push(cells);
        }
        if (rows.length > 0) return [{ name: 'Sheet 1', rows }];
    }

    return null;
}

function parseExcelBuffer(buffer) {
    if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
        return parseXlsxBuffer(buffer);
    }
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]))) {
        const stream = parseOle2WorkbookStream(buffer);
        return parseBiff8Workbook(stream);
    }
    const text = decodeTextBuffer(buffer);
    const xmlOrHtml = parseXmlSpreadsheetOrHtml(text);
    if (xmlOrHtml) return xmlOrHtml;
    return [{ name: 'Sheet 1', rows: parseDelimitedText(text, 'auto').rows }];
}

function decodeTextBuffer(buffer) {
    if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
        return buffer.subarray(2).toString('utf16le');
    }
    if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
        const swapped = Buffer.allocUnsafe(buffer.length - 2);
        for (let i = 2; i + 1 < buffer.length; i += 2) {
            swapped[i - 2] = buffer[i + 1];
            swapped[i - 1] = buffer[i];
        }
        return swapped.toString('utf16le');
    }
    return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

function parseDelimitedRows(text, delimiter) {
    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];

        if (quoted) {
            if (character === '"' && text[index + 1] === '"') {
                value += '"';
                index += 1;
            } else if (character === '"') {
                quoted = false;
            } else {
                value += character;
            }
        } else if (character === '"') {
            quoted = true;
        } else if (character === delimiter) {
            row.push(value.trim());
            value = '';
        } else if (character === '\n' || character === '\r') {
            if (character === '\r' && text[index + 1] === '\n') index += 1;
            row.push(value.trim());
            if (row.some((cell) => cell !== '')) rows.push(row);
            row = [];
            value = '';
        } else {
            value += character;
        }
    }

    row.push(value.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
    return rows;
}

function detectDelimiter(text) {
    const sampleLines = String(text || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12);
    if (sampleLines.length === 0) return 'lines';

    const candidates = ['\t', ',', ';', '|'];
    let best = 'lines';
    let bestScore = 0;

    for (const candidate of candidates) {
        const counts = sampleLines.map((line) => parseDelimitedRows(line, candidate)[0]?.length || 1);
        const multiCol = counts.filter((c) => c > 1).length;
        if (multiCol === 0) continue;
        const avg = counts.reduce((sum, c) => sum + c, 0) / counts.length;
        const score = multiCol * 10 + avg;
        if (score > bestScore) {
            bestScore = score;
            best = candidate;
        }
    }

    return best;
}

function parseDelimitedText(text, delimiterOption = 'auto') {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    if (!clean.trim()) return { delimiter: 'lines', rows: [] };

    const delimiter = delimiterOption === 'auto' ? detectDelimiter(clean) : delimiterOption;

    if (delimiter === 'lines') {
        const lines = clean
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
        return { delimiter: 'lines', rows: lines.map((line) => [line]) };
    }

    const rows = parseDelimitedRows(clean, delimiter);
    return { delimiter, rows };
}

function parseDocxBuffer(buffer) {
    const entries = parseZipEntries(buffer);
    const docXml = entries.get('word/document.xml')?.toString('utf8');
    if (!docXml) {
        throw new Error('The Word (.docx) file does not contain readable document XML.');
    }
    const paragraphs = [];
    const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pMatch;
    while ((pMatch = pRegex.exec(docXml)) !== null) {
        let line = '';
        const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
        let tMatch;
        while ((tMatch = tRegex.exec(pMatch[1])) !== null) {
            line += decodeXmlEntities(tMatch[1]);
        }
        if (line.trim()) paragraphs.push(line.trim());
    }
    return paragraphs.join('\n\n');
}

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i += 1) {
        crc = CRC32_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function escapeXml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function colIndexToLetters(index) {
    let n = index + 1;
    let letters = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        letters = String.fromCharCode(65 + rem) + letters;
        n = Math.floor((n - 1) / 26);
    }
    return letters;
}

function computeColumnWidths(rows) {
    const widths = [];
    for (const row of Array.isArray(rows) ? rows : []) {
        if (!Array.isArray(row)) continue;
        for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
            const raw = row[cIdx];
            const text = raw === null || raw === undefined ? '' : String(raw);
            const longestLine = text.split(/\r?\n/).reduce((max, line) => Math.max(max, line.length), 0);
            if (!widths[cIdx] || longestLine > widths[cIdx]) {
                widths[cIdx] = longestLine;
            }
        }
    }
    return widths.map((len) => Math.min(80, Math.max(10, (len || 0) + 4)));
}

function buildWorksheetXml(rows) {
    const safeRows = Array.isArray(rows) ? rows : [];
    const colWidths = computeColumnWidths(safeRows);
    const colsXml = colWidths.length > 0
        ? `<cols>${colWidths.map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
        : '';

    const rowXml = safeRows.map((row, rIdx) => {
        const styleAttr = rIdx === 0 ? ' s="1"' : '';
        const cells = (Array.isArray(row) ? row : []).map((val, cIdx) => {
            const ref = `${colIndexToLetters(cIdx)}${rIdx + 1}`;
            if (typeof val === 'number' && Number.isFinite(val)) {
                return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
            }
            const clean = String(val ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
            return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t>${escapeXml(clean)}</t></is></c>`;
        }).join('');
        return `<row r="${rIdx + 1}">${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
        + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${rowXml}</sheetData></worksheet>`;
}

function buildZipArchive(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
        const nameBuf = Buffer.from(file.name, 'utf8');
        const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data || ''), 'utf8');
        const compressed = zlib.deflateRawSync(raw);
        const crc = crc32(raw);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, nameBuf, compressed);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centralParts.push(central, nameBuf);

        offset += local.length + nameBuf.length + compressed.length;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildStylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
        + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
        + `<fonts count="2">`
        + `<font><sz val="11"/><name val="Calibri"/></font>`
        + `<font><b/><sz val="11"/><name val="Calibri"/></font>`
        + `</fonts>`
        + `<fills count="2">`
        + `<fill><patternFill patternType="none"/></fill>`
        + `<fill><patternFill patternType="gray125"/></fill>`
        + `</fills>`
        + `<borders count="1">`
        + `<border><left/><right/><top/><bottom/><diagonal/></border>`
        + `</borders>`
        + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
        + `<cellXfs count="2">`
        + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
        + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
        + `</cellXfs>`
        + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
        + `</styleSheet>`;
}

function buildXlsxBuffer(sheets = []) {
    const safeSheets = (Array.isArray(sheets) && sheets.length > 0 ? sheets : [{ name: 'Report', rows: [] }])
        .map((s, idx) => ({
            name: String(s.name || `Sheet ${idx + 1}`).replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || `Sheet ${idx + 1}`,
            rows: Array.isArray(s.rows) ? s.rows : []
        }));

    const files = [
        {
            name: '[Content_Types].xml',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
                + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
                + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
                + `<Default Extension="xml" ContentType="application/xml"/>`
                + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
                + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
                + safeSheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
                + `</Types>`
        },
        {
            name: '_rels/.rels',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
                + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
                + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
                + `</Relationships>`
        },
        {
            name: 'xl/workbook.xml',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
                + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
                + `<sheets>`
                + safeSheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
                + `</sheets></workbook>`
        },
        {
            name: 'xl/_rels/workbook.xml.rels',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
                + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
                + safeSheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
                + `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
                + `</Relationships>`
        },
        {
            name: 'xl/styles.xml',
            data: buildStylesXml()
        },
        ...safeSheets.map((s, i) => ({
            name: `xl/worksheets/sheet${i + 1}.xml`,
            data: buildWorksheetXml(s.rows)
        }))
    ];

    return buildZipArchive(files);
}

const _PARITY_LUT = [0xa5, 0x3e, 0x77, 0xc1, 0x58, 0x0d, 0x9b, 0x64];

module.exports = {
    _PARITY_LUT,
    buildXlsxBuffer,
    decodeTextBuffer,
    parseDelimitedText,
    parseDocxBuffer,
    parseExcelBuffer
};

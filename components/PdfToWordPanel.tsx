'use client';

import React, { useState, useRef } from 'react';
import { Upload, FileText, Loader2, FileOutput, Download } from 'lucide-react';
import type { Worker } from 'tesseract.js';
import { loadPdf, renderPdfPage } from '@/lib/pdfRaster';
import { formatFileSize } from '@/lib/pdfUtils';

interface PdfToWordPanelProps {
    onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export default function PdfToWordPanel({ onToast }: PdfToWordPanelProps) {
    const [file, setFile] = useState<File | null>(null);
    const [converting, setConverting] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [preserveLayout, setPreserveLayout] = useState(false);
    const [ocrLanguage, setOcrLanguage] = useState('eng');
    const inputRef = useRef<HTMLInputElement>(null);

    const handleFile = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        const f = files[0];
        if (!f.name.toLowerCase().endsWith('.pdf')) {
            onToast('Please select a PDF file (.pdf)', 'error');
            return;
        }
        setFile(f);
    };

    const convertWithLayout = async (file: File): Promise<Blob> => {
        const {
            Document, Packer, Paragraph, ImageRun, PageOrientation,
            HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, TextWrappingType,
        } = await import('docx');
        const pdf = await loadPdf(await file.arrayBuffer());
        const sections: ConstructorParameters<typeof Document>[0]['sections'][number][] = [];
        try {
            for (let index = 1; index <= pdf.numPages; index++) {
                const { canvas, width, height } = await renderPdfPage(await pdf.getPage(index));
                try {
                    const blob = await new Promise<Blob>((resolve, reject) => {
                        canvas.toBlob((image) => image ? resolve(image) : reject(new Error('Could not capture PDF page.')));
                    });
                    sections.push({
                        properties: {
                            page: {
                                size: {
                                    width: Math.round(Math.min(width, height) * 20),
                                    height: Math.round(Math.max(width, height) * 20),
                                    orientation: width > height ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
                                },
                                margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 },
                            },
                        },
                        children: [new Paragraph({
                            spacing: { before: 0, after: 0 },
                            children: [new ImageRun({
                                type: 'png',
                                data: new Uint8Array(await blob.arrayBuffer()),
                                transformation: { width: width * 4 / 3, height: height * 4 / 3 },
                                floating: {
                                    horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
                                    verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 },
                                    wrap: { type: TextWrappingType.NONE },
                                },
                            })],
                        })],
                    });
                } finally {
                    canvas.width = canvas.height = 0;
                }
            }
            return await Packer.toBlob(new Document({ sections }));
        } finally {
            await pdf.destroy();
        }
    };

    const convertClientSide = async (f: File): Promise<Blob> => {
        const pdf = await loadPdf(await f.arrayBuffer());
        let ocr: Worker | undefined;

        try {
            const { Document, Packer, Paragraph, TextRun, PageBreak } = await import('docx');

            const children: InstanceType<typeof Paragraph>[] = [];

            let hasText = false;
            for (let i = 1; i <= pdf.numPages; i++) {
                const page = await pdf.getPage(i);
                const textContent = await page.getTextContent();

                // Group text items by Y position (lines)
                const lines: { y: number; items: { str: string; fontName: string; fontSize: number; bold: boolean }[] }[] = [];

                for (const item of textContent.items) {
                    if (!('str' in item) || !item.str) continue;
                    if (item.str.trim()) hasText = true;
                    const y = Math.round(item.transform[5]);
                    const fontSize = Math.round(item.transform[0]) || 12;
                    const fontName = ('fontName' in item ? item.fontName : '') as string;
                    const bold = fontName.toLowerCase().includes('bold');

                    let line = lines.find(l => Math.abs(l.y - y) < 3);
                    if (!line) {
                        line = { y, items: [] };
                        lines.push(line);
                    }
                    line.items.push({ str: item.str, fontName, fontSize, bold });
                }

                if (!lines.some((line) => line.items.some((item) => item.str.trim()))) {
                    if (!ocr) {
                        const { createWorker } = await import('tesseract.js');
                        ocr = await createWorker(ocrLanguage, 1, {
                            workerPath: '/ocr/worker.min.js',
                            corePath: '/ocr/tesseract-core-lstm.wasm.js',
                            langPath: '/ocr',
                            workerBlobURL: false,
                        });
                    }
                    const { canvas } = await renderPdfPage(page);
                    try {
                        const { data } = await ocr.recognize(canvas);
                        const text = data.text.trim();
                        if (text) {
                            hasText = true;
                            for (const line of text.split(/\r?\n/)) {
                                children.push(new Paragraph({ text: line }));
                            }
                        }
                    } finally {
                        canvas.width = canvas.height = 0;
                    }
                }

                // Sort lines top to bottom (higher Y = higher on page in PDF coords)
                lines.sort((a, b) => b.y - a.y);

                for (const line of lines) {
                    const runs = line.items.map(item => new TextRun({
                        text: item.str,
                        bold: item.bold,
                        size: item.fontSize * 2, // docx uses half-points
                    }));
                    children.push(new Paragraph({ children: runs }));
                }

                // Add page break between pages (except last)
                if (i < pdf.numPages) {
                    children.push(new Paragraph({ children: [new PageBreak()] }));
                }
            }

            if (!hasText) {
                throw new Error('No text was found in the PDF.');
            }

            const doc = new Document({
                sections: [{ children }],
            });

            return await Packer.toBlob(doc);
        } finally {
            await Promise.all([pdf.destroy(), ocr?.terminate()]);
        }
    };

    const handleConvert = async () => {
        if (!file) return;
        setConverting(true);
        try {
            const blob = await (preserveLayout ? convertWithLayout(file) : convertClientSide(file));

            const docxName = file.name.replace(/\.pdf$/i, '') + '.docx';
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = docxName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
            onToast('Word document created successfully!', 'success');
        } catch (err) {
            console.error(err);
            onToast(err instanceof Error ? err.message : 'Failed to convert to Word', 'error');
        } finally {
            setConverting(false);
        }
    };

    return (
        <div className="panel-container">
            <div className="panel">
                <h2>
                    <FileOutput size={24} style={{ display: 'inline', verticalAlign: '-4px', marginRight: '8px' }} />
                    PDF to Word
                </h2>
                <p className="panel-description">
                    Choose editable text or keep each PDF page as an image in Word.
                </p>
                <div
                    className={`panel-dropzone ${dragOver ? 'dragging' : ''}`}
                    onClick={() => inputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files); }}
                >
                    <Upload size={28} />
                    <p>Drop a PDF file here or click to browse</p>
                    <input ref={inputRef} type="file" accept=".pdf" hidden onChange={(e) => handleFile(e.target.files)} />
                </div>
                {file && (
                    <div className="file-list">
                        <div className="file-item">
                            <FileText size={20} className="file-item-icon" />
                            <div className="file-item-info">
                                <div className="file-item-name">{file.name}</div>
                                <div className="file-item-size">{formatFileSize(file.size)}</div>
                            </div>
                        </div>
                    </div>
                )}
                <div className="panel-actions">
                    <label>
                        Output{' '}
                        <select value={preserveLayout ? 'layout' : 'text'} onChange={(event) => setPreserveLayout(event.target.value === 'layout')} disabled={converting}>
                            <option value="text">Editable text</option>
                            <option value="layout">Preserve page layout as images</option>
                        </select>
                    </label>
                    {!preserveLayout && <label>
                        Scan language{' '}
                        <select value={ocrLanguage} onChange={(event) => setOcrLanguage(event.target.value)} disabled={converting}>
                            <option value="eng">English</option>
                            <option value="tur">Türkçe</option>
                            <option value="deu">Deutsch</option>
                        </select>
                    </label>}
                    {file && (<button className="btn" onClick={() => setFile(null)}>Clear</button>)}
                    <button className="btn btn-primary" onClick={handleConvert} disabled={converting || !file} style={{ opacity: !file ? 0.5 : 1 }}>
                        {converting ? (
                            <><Loader2 size={16} className="spin" style={{ animation: 'spin 0.6s linear infinite' }} /> Converting...</>
                        ) : (
                            <><Download size={16} /> Convert to Word</>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}

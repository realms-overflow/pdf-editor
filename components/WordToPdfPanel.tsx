'use client';

import React, { useState, useRef } from 'react';
import { Upload, FileText, Loader2, FileType, Download } from 'lucide-react';
import { formatFileSize, downloadBlob } from '@/lib/pdfUtils';

interface WordToPdfPanelProps {
    onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export default function WordToPdfPanel({ onToast }: WordToPdfPanelProps) {
    const [file, setFile] = useState<File | null>(null);
    const [converting, setConverting] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const handleFile = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        const f = files[0];
        if (!f.name.toLowerCase().endsWith('.docx')) {
            onToast('Please select a Word file (.docx)', 'error');
            return;
        }
        setFile(f);
    };

    const renderWord = async (file: File, target: HTMLElement) => {
        const { renderAsync } = await import('docx-preview');
        await renderAsync(await file.arrayBuffer(), target, undefined, {
            className: 'royale-docx',
            breakPages: true,
            ignoreLastRenderedPageBreak: true,
            useBase64URL: true,
            renderAltChunks: false,
        });

        const wrapper = target.querySelector<HTMLElement>('.royale-docx-wrapper');
        const pages = Array.from(target.querySelectorAll<HTMLElement>('.royale-docx-wrapper > section'));
        if (!wrapper || !pages.length) throw new Error('No pages could be rendered from this Word document.');
        Object.assign(wrapper.style, { padding: '0', margin: '0', alignItems: 'flex-start', background: 'white' });
        for (const page of pages) {
            Object.assign(page.style, { margin: '0', boxShadow: 'none' });
            page.style.width ||= '210mm';
            page.style.minHeight ||= '297mm';
        }

        await Promise.all(Array.from(target.querySelectorAll('img'), (image) => image.decode().catch(() => undefined)));
        await target.ownerDocument.fonts.ready;
        return pages;
    };

    const convertClientSide = async (file: File): Promise<Uint8Array> => {
        const { jsPDF } = await import('jspdf');
        const html2canvas = (await import('html2canvas')).default;
        const target = document.createElement('div');
        target.style.cssText = 'position:fixed;left:0;top:0;width:max-content;z-index:-1;background:white;';
        document.body.appendChild(target);

        try {
            const pages = await renderWord(file, target);
            let pdf: InstanceType<typeof jsPDF> | undefined;
            for (const page of pages) {
                const { width, minHeight } = getComputedStyle(page);
                const pageWidth = parseFloat(width);
                const pageHeight = parseFloat(minHeight);
                const format = [pageWidth * 0.75, pageHeight * 0.75];
                const orientation = pageWidth > pageHeight ? 'landscape' : 'portrait';
                const contentHeight = Math.max(pageHeight, page.scrollHeight);
                const scale = Math.min(2, 4096 / Math.max(pageWidth, pageHeight));
                const pageCount = Math.max(1, Math.ceil((contentHeight - 1) / pageHeight));

                for (let index = 0; index < pageCount; index++) {
                    const image = await html2canvas(page, {
                        scale,
                        width: pageWidth,
                        height: pageHeight,
                        y: index * pageHeight,
                        windowWidth: Math.max(document.documentElement.clientWidth, Math.ceil(pageWidth)),
                        backgroundColor: '#ffffff',
                        logging: false,
                    });
                    try {
                        if (pdf) pdf.addPage(format, orientation);
                        else pdf = new jsPDF({ orientation, unit: 'pt', format });
                        pdf.addImage(image, 'PNG', 0, 0, format[0], format[1]);
                    } finally {
                        image.width = image.height = 0;
                    }
                }
            }
            if (!pdf) throw new Error('No PDF pages were created.');
            return new Uint8Array(pdf.output('arraybuffer'));
        } finally {
            target.remove();
        }
    };

    const handlePrint = async () => {
        if (!file) return;
        const preview = window.open('', '_blank');
        if (!preview) {
            onToast('Allow pop-ups to open the print preview.', 'error');
            return;
        }
        preview.opener = null;
        setConverting(true);
        try {
            const printDocument = preview.document;
            const target = printDocument.createElement('main');
            target.textContent = 'Preparing Word document…';
            printDocument.body.appendChild(target);
            printDocument.title = file.name.replace(/\.docx$/i, '');
            const pages = await renderWord(file, target);
            const style = printDocument.createElement('style');
            const sizes = pages.map((page, index) => {
                const name = `royale-page-${index}`;
                const { width, minHeight } = preview.getComputedStyle(page);
                page.style.setProperty('page', name);
                return `@page ${name} { size: ${width} ${minHeight}; margin: 0; }`;
            });
            style.textContent = `
                @page { margin: 0; }
                html, body { margin: 0; }
                @media screen {
                    body { font: 14px system-ui, sans-serif; background: #e8ebef; }
                    .print-toolbar { position: sticky; top: 0; z-index: 1; padding: 12px 16px; background: white; }
                    .print-toolbar button { font: inherit; padding: 8px 14px; cursor: pointer; }
                    main > .royale-docx-wrapper { width: max-content; }
                }
                @media print {
                    .print-toolbar { display: none; }
                    section.royale-docx { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
                    section.royale-docx + section.royale-docx { break-before: page; }
                }
                ${sizes.join('\n')}
            `;
            printDocument.head.appendChild(style);
            const toolbar = printDocument.createElement('header');
            toolbar.className = 'print-toolbar';
            const printButton = printDocument.createElement('button');
            printButton.type = 'button';
            printButton.textContent = 'Print / Save PDF';
            printButton.addEventListener('click', () => preview.print());
            toolbar.appendChild(printButton);
            printDocument.body.prepend(toolbar);
        } catch (error) {
            preview.close();
            onToast(error instanceof Error ? error.message : 'Could not open the print preview.', 'error');
        } finally {
            setConverting(false);
        }
    };

    const handleConvert = async () => {
        if (!file) return;
        setConverting(true);
        try {
            // Try server-side (LibreOffice) first
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch('/api/convert-word', {
                method: 'POST',
                body: formData,
                signal: AbortSignal.timeout(10_000),
            }).catch(() => undefined);

            if (res?.ok && res.headers.get('content-type')?.split(';')[0] === 'application/pdf') {
                const pdfBytes = new Uint8Array(await res.arrayBuffer());
                const pdfName = file.name.replace(/\.docx$/i, '') + '.pdf';
                downloadBlob(pdfBytes, pdfName);
                onToast('PDF created successfully!', 'success');
                return;
            }

            // Fallback to client-side conversion
            const pdfBytes = await convertClientSide(file);
            const pdfName = file.name.replace(/\.docx$/i, '') + '.pdf';
            downloadBlob(pdfBytes, pdfName);
            onToast('PDF created successfully!', 'success');
        } catch (err) {
            console.error(err);
            onToast(err instanceof Error ? err.message : 'Failed to convert to PDF', 'error');
        } finally {
            setConverting(false);
        }
    };

    return (
        <div className="panel-container">
            <div className="panel">
                <h2>
                    <FileType size={24} style={{ display: 'inline', verticalAlign: '-4px', marginRight: '8px' }} />
                    Word to PDF
                </h2>
                <p className="panel-description">
                    Convert Word documents (.docx) to PDF. Choose Print / Save PDF to keep text selectable.
                </p>
                <div
                    className={`panel-dropzone ${dragOver ? 'dragging' : ''}`}
                    onClick={() => inputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files); }}
                >
                    <Upload size={28} />
                    <p>Drop a Word file here or click to browse</p>
                    <input ref={inputRef} type="file" accept=".docx" hidden onChange={(e) => handleFile(e.target.files)} />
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
                    {file && (<button className="btn" onClick={() => setFile(null)}>Clear</button>)}
                    <button className="btn" onClick={handlePrint} disabled={converting || !file}>Print / Save PDF</button>
                    <button className="btn btn-primary" onClick={handleConvert} disabled={converting || !file} style={{ opacity: !file ? 0.5 : 1 }}>
                        {converting ? (
                            <><Loader2 size={16} className="spin" style={{ animation: 'spin 0.6s linear infinite' }} /> Converting...</>
                        ) : (
                            <><Download size={16} /> Convert to PDF</>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}

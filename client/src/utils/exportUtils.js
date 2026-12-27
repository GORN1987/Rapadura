// src/utils/exportUtils.js
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable'; // Import autoTable directly
import { t } from '../i18n';

export const exportToPDF = (data, columns, title = t('Data Report')) => {
    if (!data.length) return;

    const doc = new jsPDF();
    doc.text(title, 14, 15);

    const tableHeaders = [columns];
    const tableRows = data.map(row => columns.map(col => row[col] ?? ''));

    // Call autoTable directly as a function instead of doc.autoTable()
    autoTable(doc, {
        head: tableHeaders,
        body: tableRows,
        startY: 20,
        styles: { fontSize: 8 },
        headStyles: { fillColor: [79, 70, 229] },
    });

    doc.save(`${title.toLowerCase().replace(/\s+/g, '_')}_report.pdf`);
};
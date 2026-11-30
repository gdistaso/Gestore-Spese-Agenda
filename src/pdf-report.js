import { jsPDF } from "jspdf";

const CATEGORY_RGB = {
  Alimentari: [37, 99, 235],
  Trasporti: [5, 150, 105],
  Svago: [217, 119, 6],
  Casa: [124, 58, 237],
  Altro: [100, 116, 139],
};

function sanitizePdfText(value) {
  if (value === null || value === undefined) return "";
  // Strip emojis / surrogate pairs unsupported by standard PDF Type1 fonts while keeping €, Italian accents, and punctuation
  return String(value)
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    .replace(/[\u2600-\u27BF\uFE0F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatEuroPdf(amount) {
  const num = Number(amount || 0);
  const sign = num < 0 ? "-" : "";
  return `${sign}€ ${Math.abs(num).toFixed(2)}`;
}

function getCategoryRgb(cat) {
  return CATEGORY_RGB[cat] || [71, 85, 105];
}

export function generateMonthlyPdfReport(payload) {
  const {
    monthKey = "",
    monthLabel = "Mese Selezionato",
    generatedAtLabel = "",
    expenses = [],
    categoryBreakdown = [],
    completedReminders = [],
    savingsGoal = null,
    achievedNotes = [],
  } = payload || {};

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const footerReserved = 14;
  let y = 0;

  const drawContinuationHeader = () => {
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, pageWidth, 14, "F");
    doc.setDrawColor(226, 232, 240);
    doc.line(0, 14, pageWidth, 14);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(37, 99, 235);
    doc.text(sanitizePdfText(`Report Mensile - ${monthLabel}`), margin, 9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(100, 116, 139);
    doc.text("Gestore Spese & Agenda", pageWidth - margin, 9, { align: "right" });
    y = 20;
  };

  const ensureSpace = (neededHeight) => {
    if (y + neededHeight > pageHeight - footerReserved) {
      doc.addPage();
      drawContinuationHeader();
      return true;
    }
    return false;
  };

  const drawSectionTitle = (title, subtitle) => {
    ensureSpace(16);
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(margin, y, 2.5, 6, 1, 1, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 24, 39);
    doc.text(sanitizePdfText(title), margin + 5, y + 4.8);
    y += 7;
    if (subtitle) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(107, 114, 128);
      doc.text(sanitizePdfText(subtitle), margin + 5, y + 3.2);
      y += 5.5;
    }
    y += 1.5;
  };

  // =========================================================================
  // 1. HEADER PRINCIPALE
  // =========================================================================
  doc.setFillColor(37, 99, 235);
  doc.rect(0, 0, pageWidth, 30, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text(sanitizePdfText(`Report Mensile: ${monthLabel}`), margin, 13);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(219, 234, 254);
  const subText = generatedAtLabel
    ? `Gestore Spese & Agenda · Generato il ${generatedAtLabel}`
    : "Gestore Spese & Agenda";
  doc.text(sanitizePdfText(subText), margin, 21.5);

  if (monthKey) {
    doc.setFillColor(29, 78, 216);
    doc.roundedRect(pageWidth - margin - 34, 9, 34, 10, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(sanitizePdfText(monthKey), pageWidth - margin - 17, 15.3, { align: "center" });
  }

  y = 38;

  // =========================================================================
  // 2. SCHEDE RIEPILOGATIVE (KPI)
  // =========================================================================
  const totalSpent = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const completedCount = completedReminders.length;
  const completedAmountTotal = completedReminders.reduce(
    (sum, r) => sum + (Number(r.amount) > 0 ? Number(r.amount) : 0),
    0
  );

  const hasGoal = Boolean(savingsGoal && Number(savingsGoal.targetAmount) > 0);
  const goalPct = hasGoal ? Number(savingsGoal.progressPct || 0) : 0;
  const goalReached = hasGoal && Boolean(savingsGoal.isReached);

  let budgetStatusValue = "N/D";
  let budgetStatusSub = "Entrate non impostate";
  let budgetColor = [71, 85, 105];
  if (savingsGoal && Number(savingsGoal.monthlyIncome) > 0) {
    const marginVal = Number(savingsGoal.monthlyIncome) - totalSpent;
    budgetStatusValue = formatEuroPdf(marginVal);
    budgetStatusSub =
      marginVal >= 0
        ? `Su € ${Number(savingsGoal.monthlyIncome).toFixed(2)} di budget`
        : "Spese oltre il budget";
    budgetColor = marginVal >= 0 ? [5, 150, 105] : [220, 38, 38];
  }

  const cardGap = 4;
  const cardWidth = (contentWidth - cardGap * 3) / 4;
  const cardHeight = 22;

  const kpiCards = [
    {
      label: "TOTALE SPESE MESE",
      value: formatEuroPdf(totalSpent),
      sub: expenses.length === 1 ? "1 spesa registrata" : `${expenses.length} spese registrate`,
      accent: [37, 99, 235],
    },
    {
      label: "SCADENZE COMPLETATE",
      value: String(completedCount),
      sub: completedAmountTotal > 0 ? `Valore ${formatEuroPdf(completedAmountTotal)}` : "Nel periodo",
      accent: [5, 150, 105],
    },
    {
      label: "OBIETTIVO RISPARMIO",
      value: hasGoal ? `${goalPct}%` : "Non imp.",
      sub: hasGoal
        ? goalReached
          ? "Obiettivo raggiunto"
          : `${formatEuroPdf(savingsGoal.currentSaved)} / ${formatEuroPdf(savingsGoal.targetAmount)}`
        : "Nessun obiettivo",
      accent: goalReached ? [5, 150, 105] : [124, 58, 237],
    },
    {
      label: "MARGINE DEL MESE",
      value: budgetStatusValue,
      sub: budgetStatusSub,
      accent: budgetColor,
    },
  ];

  kpiCards.forEach((card, idx) => {
    const cx = margin + idx * (cardWidth + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(cx, y, cardWidth, cardHeight, 2, 2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(card.label), cx + 3, y + 5.2);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...card.accent);
    doc.text(sanitizePdfText(card.value), cx + 3, y + 12.8);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(sanitizePdfText(card.sub), cardWidth - 6);
    doc.text(subLines[0] || "", cx + 3, y + 18.5);
  });

  y += cardHeight + 9;

  // =========================================================================
  // 3. SEZIONE 1: RIPARTIZIONE SPESE PER CATEGORIA
  // =========================================================================
  drawSectionTitle(
    "1. Ripartizione Spese per Categoria",
    `Distribuzione delle uscite di ${monthLabel}`
  );

  const activeCategories = (categoryBreakdown || []).filter((c) => Number(c.amount) > 0);
  if (activeCategories.length === 0) {
    ensureSpace(12);
    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(margin, y, contentWidth, 10, 2, 2, "FD");
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text("Nessuna spesa registrata in questo mese.", margin + 4, y + 6.4);
    y += 15;
  } else {
    const sortedCats = [...activeCategories].sort((a, b) => Number(b.amount) - Number(a.amount));
    sortedCats.forEach((catItem) => {
      ensureSpace(10);
      const amt = Number(catItem.amount || 0);
      const pct = totalSpent > 0 ? (amt / totalSpent) * 100 : 0;
      const rgb = getCategoryRgb(catItem.category);
      const countLabel = catItem.count === 1 ? "1 spesa" : `${catItem.count} spese`;

      doc.setFillColor(...rgb);
      doc.circle(margin + 2.5, y + 3.2, 1.5, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(31, 41, 55);
      doc.text(sanitizePdfText(catItem.category), margin + 6.5, y + 4.2);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(107, 114, 128);
      doc.text(sanitizePdfText(`(${countLabel})`), margin + 38, y + 4.2);

      // Proportional progress bar
      const barX = margin + 62;
      const barW = 72;
      doc.setFillColor(229, 231, 235);
      doc.roundedRect(barX, y + 1.7, barW, 3.2, 1.2, 1.2, "F");
      const fillW = Math.max(2, (barW * Math.min(100, pct)) / 100);
      doc.setFillColor(...rgb);
      doc.roundedRect(barX, y + 1.7, fillW, 3.2, 1.2, 1.2, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(55, 65, 81);
      doc.text(`${pct.toFixed(1)}%`, margin + 150, y + 4.2, { align: "right" });

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(17, 24, 39);
      doc.text(sanitizePdfText(formatEuroPdf(amt)), pageWidth - margin, y + 4.2, { align: "right" });

      y += 7.5;
    });
    y += 4;
  }

  // =========================================================================
  // 4. SEZIONE 2: SCADENZE COMPLETATE DEL MESE
  // =========================================================================
  drawSectionTitle(
    "2. Scadenze e Promemoria Completati",
    `Attivita portate a termine nel periodo ${monthLabel}`
  );

  if (completedReminders.length === 0) {
    ensureSpace(12);
    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(margin, y, contentWidth, 10, 2, 2, "FD");
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text("Nessuna scadenza completata registrata in questo mese.", margin + 4, y + 6.4);
    y += 15;
  } else {
    const drawRemindersTableHeader = () => {
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, 7, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text("Titolo / Dettaglio", margin + 3, y + 4.7);
      doc.text("Tipo & Categoria", margin + 84, y + 4.7);
      doc.text("Data", margin + 126, y + 4.7);
      doc.text("Importo", margin + 156, y + 4.7, { align: "right" });
      doc.text("Stato", pageWidth - margin - 3, y + 4.7, { align: "right" });
      y += 7.5;
    };

    ensureSpace(14);
    drawRemindersTableHeader();

    completedReminders.forEach((rem, idx) => {
      const titleText = sanitizePdfText(rem.title || "Scadenza");
      const noteText = rem.note ? sanitizePdfText(rem.note) : "";
      const titleLines = doc.splitTextToSize(titleText, 77);
      const noteLines = noteText ? doc.splitTextToSize(noteText, 77).slice(0, 2) : [];
      const rowHeight = Math.max(8, titleLines.length * 4.2 + noteLines.length * 3.6 + 3);

      if (ensureSpace(rowHeight + 2)) {
        drawRemindersTableHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentWidth, rowHeight, "F");
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(17, 24, 39);
      doc.text(titleLines, margin + 3, y + 4.5);

      if (noteLines.length > 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(107, 114, 128);
        doc.text(noteLines, margin + 3, y + 4.5 + titleLines.length * 4.1);
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(55, 65, 81);
      doc.text(
        sanitizePdfText(`${rem.type || "Scadenza"} - ${rem.category || "Altro"}`),
        margin + 84,
        y + 4.5
      );

      doc.text(sanitizePdfText(rem.dateLabel || "-"), margin + 126, y + 4.5);

      const amtText = Number(rem.amount) > 0 ? formatEuroPdf(rem.amount) : "-";
      doc.setFont("helvetica", "bold");
      doc.text(sanitizePdfText(amtText), margin + 156, y + 4.5, { align: "right" });

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(5, 150, 105);
      doc.text("Completata", pageWidth - margin - 3, y + 4.5, { align: "right" });

      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
      y += rowHeight;
    });
    y += 5;
  }

  // =========================================================================
  // 5. SEZIONE 3: OBIETTIVI RAGGIUNTI & STATO RISPARMIO
  // =========================================================================
  drawSectionTitle(
    "3. Obiettivi Raggiunti & Risparmio",
    "Avanzamento obiettivo di risparmio, traguardi mensili ed elenchi completati"
  );

  if (hasGoal) {
    ensureSpace(30);
    const boxBg = goalReached ? [236, 253, 245] : [239, 246, 255];
    const boxBorder = goalReached ? [167, 243, 208] : [191, 219, 254];
    const badgeColor = goalReached ? [5, 150, 105] : [37, 99, 235];

    doc.setFillColor(...boxBg);
    doc.setDrawColor(...boxBorder);
    doc.roundedRect(margin, y, contentWidth, 26, 2.5, 2.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(17, 24, 39);
    const gTitle = savingsGoal.goalName
      ? `Obiettivo: ${savingsGoal.goalName}`
      : "Obiettivo di Risparmio";
    doc.text(sanitizePdfText(gTitle), margin + 4, y + 6.5);

    // Status pill
    doc.setFillColor(...badgeColor);
    doc.roundedRect(pageWidth - margin - 34, y + 2.8, 30, 5.5, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.2);
    doc.setTextColor(255, 255, 255);
    doc.text(goalReached ? "RAGGIUNTO" : "IN CORSO", pageWidth - margin - 19, y + 6.6, {
      align: "center",
    });

    // Progress bar
    const pBarX = margin + 4;
    const pBarW = contentWidth - 26;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pBarX, y + 10.5, pBarW, 4, 1.5, 1.5, "F");
    if (goalPct > 0) {
      doc.setFillColor(...badgeColor);
      doc.roundedRect(pBarX, y + 10.5, Math.max(3, (pBarW * Math.min(100, goalPct)) / 100), 4, 1.5, 1.5, "F");
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...badgeColor);
    doc.text(`${goalPct}%`, pageWidth - margin - 4, y + 13.7, { align: "right" });

    // Progress details
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.3);
    doc.setTextColor(55, 65, 81);
    const remaining = Math.max(0, Number(savingsGoal.targetAmount) - Number(savingsGoal.currentSaved));
    const detailLine = goalReached
      ? `Accumulati ${formatEuroPdf(savingsGoal.currentSaved)} su un traguardo di ${formatEuroPdf(savingsGoal.targetAmount)}. Obiettivo raggiunto!`
      : `Risparmiati ${formatEuroPdf(savingsGoal.currentSaved)} su ${formatEuroPdf(savingsGoal.targetAmount)} - Mancano ${formatEuroPdf(remaining)}.`;
    doc.text(sanitizePdfText(detailLine), margin + 4, y + 19.5);

    if (savingsGoal.forecastText) {
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(sanitizePdfText(savingsGoal.forecastText), margin + 4, y + 23.8);
    }
    y += 30;
  }

  // Monthly achievements / milestones list
  const achievements = [];
  if (goalReached) {
    achievements.push(
      `Obiettivo di risparmio "${savingsGoal.goalName || "Principale"}" raggiunto (${formatEuroPdf(savingsGoal.currentSaved)} / ${formatEuroPdf(savingsGoal.targetAmount)}).`
    );
  }
  if (savingsGoal && Number(savingsGoal.monthlyIncome) > 0 && totalSpent <= Number(savingsGoal.monthlyIncome)) {
    const savedThisMonth = Number(savingsGoal.monthlyIncome) - totalSpent;
    achievements.push(
      `Budget mensile rispettato: spese contenute entro le entrate con avanzo di ${formatEuroPdf(savedThisMonth)}.`
    );
  }
  if (completedCount > 0) {
    achievements.push(
      completedCount === 1
        ? "1 scadenza completata puntualmente nel mese."
        : `${completedCount} scadenze completate nel mese.`
    );
  }
  if (Array.isArray(achievedNotes) && achievedNotes.length > 0) {
    achievedNotes.forEach((nTitle) => {
      achievements.push(`Elenco completato al 100%: "${nTitle}".`);
    });
  }

  if (achievements.length === 0 && !hasGoal) {
    ensureSpace(12);
    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(margin, y, contentWidth, 10, 2, 2, "FD");
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text("Nessun obiettivo di risparmio o traguardo completato registrato per questo mese.", margin + 4, y + 6.4);
    y += 15;
  } else if (achievements.length > 0) {
    achievements.forEach((msg) => {
      const wrapped = doc.splitTextToSize(sanitizePdfText(msg), contentWidth - 10);
      const h = wrapped.length * 4.3 + 3;
      ensureSpace(h + 2);
      doc.setFillColor(16, 185, 129);
      doc.circle(margin + 3, y + 2.7, 1.3, "F");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.7);
      doc.setTextColor(31, 41, 55);
      doc.text(wrapped, margin + 7, y + 3.6);
      y += h;
    });
    y += 4;
  }

  // =========================================================================
  // 6. SEZIONE 4: ELENCO DETTAGLIATO SPESE DEL MESE
  // =========================================================================
  drawSectionTitle(
    "4. Dettaglio Spese del Mese",
    expenses.length > 0
      ? `Elenco completo delle ${expenses.length} spese registrate in ${monthLabel}`
      : `Nessuna spesa presente in ${monthLabel}`
  );

  if (expenses.length === 0) {
    ensureSpace(12);
    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(margin, y, contentWidth, 10, 2, 2, "FD");
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(107, 114, 128);
    doc.text("Nessuna spesa da elencare per il mese selezionato.", margin + 4, y + 6.4);
    y += 14;
  } else {
    const drawExpensesTableHeader = () => {
      doc.setFillColor(37, 99, 235);
      doc.rect(margin, y, contentWidth, 7.2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text("Data", margin + 3, y + 4.9);
      doc.text("Descrizione", margin + 25, y + 4.9);
      doc.text("Categoria", margin + 94, y + 4.9);
      doc.text("Negozio", margin + 123, y + 4.9);
      doc.text("Qta", margin + 157, y + 4.9, { align: "right" });
      doc.text("Importo", pageWidth - margin - 3, y + 4.9, { align: "right" });
      y += 7.5;
    };

    ensureSpace(16);
    drawExpensesTableHeader();

    expenses.forEach((exp, idx) => {
      const dateStr = sanitizePdfText(exp.dateFormatted || exp.date || "-");
      const tagsSuffix =
        Array.isArray(exp.tags) && exp.tags.length > 0
          ? ` [${exp.tags.join(" ")}]`
          : "";
      const fxSuffix =
        exp.originalCurrency &&
        exp.originalCurrency !== "EUR" &&
        Number(exp.originalAmount) > 0
          ? ` (${Number(exp.originalAmount).toFixed(2)} ${exp.originalCurrency})`
          : "";
      const descStr = sanitizePdfText(`${exp.description || "Spesa"}${fxSuffix}${tagsSuffix}`);
      const catStr = sanitizePdfText(exp.category || "Altro");
      const storeStr = sanitizePdfText(exp.store || "-");
      const qtyStr = String(exp.quantity && Number(exp.quantity) > 0 ? Number(exp.quantity) : 1);
      const amtStr = sanitizePdfText(formatEuroPdf(exp.amount || 0));

      const descLines = doc.splitTextToSize(descStr, 65);
      const storeLines = doc.splitTextToSize(storeStr, 28);
      const maxLines = Math.max(descLines.length, storeLines.length, 1);
      const rowHeight = Math.max(7.2, maxLines * 4.1 + 3);

      if (ensureSpace(rowHeight + 2)) {
        drawExpensesTableHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentWidth, rowHeight, "F");
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(dateStr, margin + 3, y + 4.6);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.3);
      doc.setTextColor(17, 24, 39);
      doc.text(descLines, margin + 25, y + 4.6);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...getCategoryRgb(exp.category));
      doc.text(catStr, margin + 94, y + 4.6);

      doc.setTextColor(71, 85, 105);
      doc.text(storeLines, margin + 123, y + 4.6);

      doc.text(qtyStr, margin + 157, y + 4.6, { align: "right" });

      doc.setFont("helvetica", "bold");
      doc.setTextColor(17, 24, 39);
      doc.text(amtStr, pageWidth - margin - 3, y + 4.6, { align: "right" });

      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
      y += rowHeight;
    });

    // Total row
    ensureSpace(11);
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.rect(margin, y, contentWidth, 8.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(30, 58, 138);
    doc.text(sanitizePdfText(`TOTALE SPESE (${monthLabel.toUpperCase()})`), margin + 3, y + 5.6);
    doc.text(sanitizePdfText(formatEuroPdf(totalSpent)), pageWidth - margin - 3, y + 5.6, {
      align: "right",
    });
    y += 12;
  }

  // =========================================================================
  // 7. FOOTER SU TUTTE LE PAGINE
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(107, 114, 128);
    doc.text(
      sanitizePdfText(`Gestore Spese & Agenda - Report Mensile (${monthLabel})`),
      margin,
      pageHeight - 5.5
    );
    doc.text(`Pagina ${p} di ${totalPages}`, pageWidth - margin, pageHeight - 5.5, {
      align: "right",
    });
  }

  const safeSlug = monthKey || "mensile";
  const fileName = `report-mensile-${safeSlug}.pdf`;
  const pdfBlob = doc.output("blob");
  const blobUrl = URL.createObjectURL(pdfBlob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);

  return fileName;
}

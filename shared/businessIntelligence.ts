import {
  normalizeSupportedLanguage,
  type Expense,
  type FinancialTransactionRecord,
  type Product,
  type Sale,
  type SecurityAlertRecord,
  type StockMovementRecord,
  type SupportedLanguage,
} from '../src/types/domain.js';

export interface InventoryIntelligenceItem {
  productId: string;
  name: string;
  sku: string;
  currentStock: number;
  minStock: number;
  unitsSoldPeriod: number;
  avgDailySales: number;
  velocity: 'fast' | 'steady' | 'slow';
  estimatedDaysToStockout: number | null;
  recommendedRestockQty: number;
  status: 'critical' | 'reorder' | 'healthy' | 'overstock';
}

export interface SalesForecastSummary {
  historicalDays: number;
  actualTotalSales: number;
  actualDailyAverage: number;
  estimatedNext30DaysLow: number;
  estimatedNext30DaysMid: number;
  estimatedNext30DaysHigh: number;
  trendDirection: 'up' | 'down' | 'stable' | 'insufficient_data';
  confidenceLevel: 'high' | 'moderate' | 'low';
  uncertaintyNoteEn: string;
  uncertaintyNoteSw: string;
  uncertaintyNote: string;
}

export interface AdvisorRecommendation {
  id: string;
  category: 'profitability' | 'expenses' | 'inventory' | 'security';
  priority: 'high' | 'medium' | 'low';
  titleEn: string;
  titleSw: string;
  title: string;
  rationaleEn: string;
  rationaleSw: string;
  rationale: string;
  actionEn: string;
  actionSw: string;
  action: string;
  requiresHumanApproval: boolean;
}

const FORECAST_EMPTY_NOTES: Record<SupportedLanguage, string> = {
  en: 'No historical sales recorded yet. Estimates remain at 0 until actual sales are logged.',
  sw: 'Hakuna mauzo ya kihistoria yaliyorekodiwa bado. Makadirio yanabaki 0 hadi mauzo halisi yarekodiwe.',
  fr: 'Aucune vente historique enregistrée pour le moment. Les estimations restent à 0 jusqu’à l’enregistrement des ventes réelles.',
  ar: 'لم يتم تسجيل مبيعات تاريخية بعد. تبقى التقديرات عند 0 حتى يتم تسجيل المبيعات الفعلية.',
  es: 'Aún no se han registrado ventas históricas. Las estimaciones permanecen en 0 hasta registrar ventas reales.',
  pt: 'Nenhuma venda histórica registrada ainda. As estimativas permanecem em 0 até que vendas reais sejam lançadas.',
  de: 'Noch keine historischen Verkäufe erfasst. Schätzungen bleiben bei 0, bis echte Verkäufe vorliegen.',
  zh: '尚未记录历史销售数据。在录入实际销售前，预估值保持为 0。',
  ja: '過去の売上がまだ記録されていません。実際の売上が記録されるまで予測は 0 となります。',
  hi: 'अभी तक कोई ऐतिहासिक बिक्री दर्ज नहीं हुई है। वास्तविक बिक्री दर्ज होने तक अनुमान 0 रहता है।',
  it: 'Nessuna vendita storica ancora registrata. Le stime restano a 0 finché non vengono registrate vendite reali.',
  ru: 'Исторические продажи еще не зафиксированы. Оценки остаются на 0 до ввода реальных продаж.',
  tr: 'Henüz geçmiş satış kaydı yok. Gerçek satışlar girilene kadar tahminler 0 kalır.',
  id: 'Belum ada penjualan historis yang dicatat. Estimasi tetap 0 sampai penjualan nyata dicatat.',
  ko: '아직 과거 매출 기록이 없습니다. 실제 매출이 기록될 때까지 추정치는 0으로 유지됩니다.',
};

function formatForecastNote(lang: SupportedLanguage, count: number, days: number, pct: number): string {
  if (count === 0) return FORECAST_EMPTY_NOTES[lang] || FORECAST_EMPTY_NOTES.en;
  const templates: Record<SupportedLanguage, string> = {
    en: `AI Estimate based on ${count} actual sale(s) over ${days} days (±${pct}% uncertainty range). Forecasts are directional estimates, never guaranteed results.`,
    sw: `Makadirio ya AI kulingana na mauzo halisi ${count} ndani ya siku ${days} (wigo wa kutokuwa na uhakika ±${pct}%). Makadirio si matokeo ya uhakika.`,
    fr: `Estimation IA basée sur ${count} vente(s) réelle(s) sur ${days} jours (marge d’incertitude ±${pct}%). Prévisions indicatives et non garanties.`,
    ar: `تقدير الذكاء الاصطناعي استناداً إلى ${count} عملية بيع فعلية خلال ${days} يوماً (نطاق عدم يقين ±${pct}%). التوقعات إرشادية وليست مضمونة.`,
    es: `Estimación de IA basada en ${count} venta(s) real(es) en ${days} días (margen ±${pct}%). Los pronósticos son orientativos, no garantizados.`,
    pt: `Estimativa de IA com base em ${count} venda(s) real(is) em ${days} dias (margem de ±${pct}%). Previsões são indicativas, não garantidas.`,
    de: `KI-Schätzung auf Basis von ${count} echten Verkäufen über ${days} Tage (±${pct}% Schwankung). Prognosen sind Richtwerte ohne Gewähr.`,
    zh: `基于过去 ${days} 天内 ${count} 笔真实销售的 AI 估算（误差范围 ±${pct}%）。预测仅供参考，不保证实际结果。`,
    ja: `過去${days}日間の実売${count}件に基づくAI推定（誤差範囲 ±${pct}%）。予測は目安であり保証値ではありません。`,
    hi: `${days} दिनों में ${count} वास्तविक बिक्री पर आधारित AI अनुमान (±${pct}% अनिश्चितता)। पूर्वानुमान दिशात्मक हैं, गारंटी नहीं।`,
    it: `Stima IA basata su ${count} vendite reali in ${days} giorni (margine ±${pct}%). Le previsioni sono indicative, non garantite.`,
    ru: `Оценка ИИ на основе ${count} реальных продаж за ${days} дн. (погрешность ±${pct}%). Прогнозы носят ориентировочный характер.`,
    tr: `${days} gün içindeki ${count} gerçek satışa dayalı YZ tahmini (±%${pct} belirsizlik). Tahminler yönlendiricidir, garanti değildir.`,
    id: `Estimasi AI berdasarkan ${count} penjualan nyata selama ${days} hari (rentang ±${pct}%). Perkiraan bersifat indikatif, bukan jaminan.`,
    ko: `${days}일 동안의 실제 매출 ${count}건을 기반으로 한 AI 추정치(오차 범위 ±${pct}%). 예측은 참고용이며 보장된 결과가 아닙니다.`,
  };
  return templates[lang] || templates.en;
}

function localizeBiAdvisor(
  lang: SupportedLanguage,
  kind: 'starter' | 'restock' | 'expenses' | 'security',
  params: {
    restockLen?: number;
    topName?: string;
    currentStock?: number;
    minStock?: number;
    restockQty?: number;
    ratio?: number;
    openAlerts?: number;
  },
): { title: string; rationale: string; action: string } {
  if (kind === 'starter') {
    const map: Record<SupportedLanguage, { title: string; rationale: string; action: string }> = {
      en: {
        title: 'Start Recording Daily Sales & Expenses',
        rationale: 'Your ledger currently has 0 recorded sales. Logging transactions unlocks accurate profit margins and restock timelines.',
        action: 'Record your first sale and opening inventory quantities with human verification.',
      },
      sw: {
        title: 'Anza Kurekodi Mauzo na Matumizi ya Kila Siku',
        rationale: 'Daftari lako halina mauzo yaliyorekodiwa bado. Kurekodi miamala kutawezesha uchambuzi sahihi wa faida na ratiba ya kuagiza stoo.',
        action: 'Rekodi mauzo yako ya kwanza na idadi ya stoo ya awali kwa uthibitisho wako.',
      },
      fr: {
        title: 'Commencez à enregistrer ventes et dépenses',
        rationale: 'Votre registre contient 0 vente enregistrée. Saisir vos transactions débloque marges et prévisions de stock.',
        action: 'Enregistrez votre première vente et votre stock initial avec validation humaine.',
      },
      ar: {
        title: 'ابدأ بتسجيل المبيعات والمصروفات اليومية',
        rationale: 'سجلك يحتوي على 0 مبيعات حالياً. تسجيل المعاملات يفتح تحليلات هامش الربح وجداول إعادة التعبئة.',
        action: 'سجل أول عملية بيع وكميات المخزون الافتتاحية بمراجعة بشرية.',
      },
      es: {
        title: 'Comienza a registrar ventas y gastos diarios',
        rationale: 'Tu libro tiene 0 ventas registradas. Anotar transacciones habilita márgenes reales y alertas de reposición.',
        action: 'Registra tu primera venta y el inventario inicial con verificación humana.',
      },
      pt: {
        title: 'Comece a registrar vendas e despesas diárias',
        rationale: 'Seu livro ainda tem 0 vendas registradas. Lançar transações libera margens reais e prazos de reposição.',
        action: 'Registre sua primeira venda e o estoque inicial com validação humana.',
      },
      de: {
        title: 'Tägliche Verkäufe & Ausgaben erfassen',
        rationale: 'Ihr Buch enthält noch 0 Verkäufe. Erfasste Buchungen ermöglichen präzise Margen und Nachbestellzeiten.',
        action: 'Erfassen Sie Ihren ersten Verkauf und den Anfangsbestand mit manueller Prüfung.',
      },
      zh: {
        title: '开始记录每日销售与支出',
        rationale: '当前账本尚无销售记录。录入交易即可解锁准确的利润率与补货时间预测。',
        action: '在人工确认下记录您的第一笔销售和期初库存数量。',
      },
      ja: {
        title: '毎日の売上と経費の記録を開始',
        rationale: '現在売上の記録が0件です。取引を記録すると正確な利益率や補充時期を分析できます。',
        action: '確認の上で最初の売上と期首在庫を記録してください。',
      },
      hi: {
        title: 'दैनिक बिक्री और खर्च दर्ज करना शुरू करें',
        rationale: 'आपके खाते में अभी 0 बिक्री दर्ज है। लेनदेन दर्ज करने से सही लाभ मार्जिन और स्टॉक पूर्वानुमान खुलते हैं।',
        action: 'मानवीय सत्यापन के साथ अपनी पहली बिक्री और प्रारंभिक स्टॉक दर्ज करें।',
      },
      it: {
        title: 'Inizia a registrare vendite e spese giornaliere',
        rationale: 'Il registro ha attualmente 0 vendite. Registrare le operazioni sblocca margini reali e piani di riordino.',
        action: 'Registra la prima vendita e le scorte iniziali con verifica umana.',
      },
      ru: {
        title: 'Начните вести учет продаж и расходов',
        rationale: 'В журнале пока 0 продаж. Фиксация операций открывает точный расчет маржи и сроков пополнения.',
        action: 'Запишите первую продажу и начальные остатки с проверкой вручную.',
      },
      tr: {
        title: 'Günlük Satış ve Giderleri Kaydetmeye Başlayın',
        rationale: 'Defterinizde henüz 0 satış var. İşlemleri girmek kâr marjlarını ve stok yenileme analizini açar.',
        action: 'Onayınızla ilk satışınızı ve başlangıç stok miktarlarını kaydedin.',
      },
      id: {
        title: 'Mulai Mencatat Penjualan & Pengeluaran Harian',
        rationale: 'Buku Anda masih mencatat 0 penjualan. Mencatat transaksi membuka analisis margin laba dan jadwal restok.',
        action: 'Catat penjualan pertama dan stok awal Anda dengan verifikasi pengguna.',
      },
      ko: {
        title: '일일 매출 및 지출 기록 시작하기',
        rationale: '현재 기록된 매출이 0건입니다. 거래를 기록하면 정확한 수익률과 재고 보충 일정을 확인할 수 있습니다.',
        action: '직접 확인을 거쳐 첫 매출과 기초 재고 수량을 기록하세요.',
      },
    };
    return map[lang] || map.en;
  }

  if (kind === 'restock') {
    const count = params.restockLen || 0;
    const top = params.topName || '';
    const stock = params.currentStock || 0;
    const min = params.minStock || 0;
    const qty = params.restockQty || min;
    const map: Record<SupportedLanguage, { title: string; rationale: string; action: string }> = {
      en: {
        title: `Review Restock for ${count} Low-Stock Product(s)`,
        rationale: `${top} has ${stock} unit(s) left (min threshold: ${min}).`,
        action: `Approve a restock order of ~${qty} unit(s) in Inventory or Purchases.`,
      },
      sw: {
        title: `Kagua Uagizaji wa Bidhaa ${count} Zenye Stoo Ndogo`,
        rationale: `${top} ina vitengo ${stock} vilivyobaki (kiwango cha chini: ${min}).`,
        action: `Idhinisha oda ya kuongeza takriban vitengo ${qty} kwenye Stoo au Manunuzi.`,
      },
      fr: {
        title: `Vérifier le réapprovisionnement (${count} produit(s))`,
        rationale: `${top} : ${stock} unité(s) restante(s) (seuil min : ${min}).`,
        action: `Validez une commande de ~${qty} unité(s) dans Stock ou Achats.`,
      },
      ar: {
        title: `مراجعة إعادة التعبئة لـ ${count} منتجات منخفضة المخزون`,
        rationale: `يتبقى من ${top} عدد ${stock} وحدة (الحد الأدنى: ${min}).`,
        action: `اعتماد طلب إعادة تعبئة بنحو ${qty} وحدة في المخزون أو المشتريات.`,
      },
      es: {
        title: `Revisar reposición de ${count} producto(s) con stock bajo`,
        rationale: `${top} tiene ${stock} unidad(es) restante(s) (mínimo: ${min}).`,
        action: `Aprueba un pedido de ~${qty} unidad(es) en Inventario o Compras.`,
      },
      pt: {
        title: `Revisar reposição de ${count} produto(s) em baixa`,
        rationale: `${top} possui ${stock} unidade(s) restante(s) (mínimo: ${min}).`,
        action: `Aprove um pedido de ~${qty} unidade(s) em Estoque ou Compras.`,
      },
      de: {
        title: `Nachbestellung für ${count} Produkt(e) prüfen`,
        rationale: `${top} hat noch ${stock} Stück auf Lager (Mindestbestand: ${min}).`,
        action: `Bestellen Sie ~${qty} Stück im Bereich Bestand oder Einkauf nach.`,
      },
      zh: {
        title: `审核 ${count} 件低库存商品补货`,
        rationale: `${top} 仅剩 ${stock} 件（最低阈值：${min}）。`,
        action: `请在库存或采购中批准补货约 ${qty} 件。`,
      },
      ja: {
        title: `在庫僅少商品 ${count} 件の補充を確認`,
        rationale: `${top} の残数は ${stock} 点です（最小基準: ${min}）。`,
        action: `在庫または仕入から約 ${qty} 点の補充発注を承認してください。`,
      },
      hi: {
        title: `${count} कम-स्टॉक उत्पाद(ओं) की पुनः पूर्ति की समीक्षा करें`,
        rationale: `${top} की ${stock} इकाई शेष हैं (न्यूनतम सीमा: ${min})।`,
        action: `इन्वेंट्री या खरीद में ~${qty} इकाई के रीस्टॉक ऑर्डर को स्वीकृत करें।`,
      },
      it: {
        title: `Rivedi riordino per ${count} prodotto/i in esaurimento`,
        rationale: `${top} ha ${stock} unità rimaste (soglia minima: ${min}).`,
        action: `Approva un ordine di ~${qty} unità in Magazzino o Acquisti.`,
      },
      ru: {
        title: `Проверьте пополнение ${count} товар(ов) с низким остатком`,
        rationale: `${top}: осталось ${stock} ед. (мин. порог: ${min}).`,
        action: `Утвердите закупку ~${qty} ед. в разделе Склад или Закупки.`,
      },
      tr: {
        title: `${count} Düşük Stoklu Ürün İçin Yenilemeyi İncele`,
        rationale: `${top} için ${stock} adet kaldı (alt sınır: ${min}).`,
        action: `Stok veya Satın Alma bölümünden ~${qty} adetlik siparişi onaylayın.`,
      },
      id: {
        title: `Tinjau Restok untuk ${count} Produk Stok Rendah`,
        rationale: `${top} tersisa ${stock} unit (batas minimum: ${min}).`,
        action: `Setujui pesanan restok ~${qty} unit di Inventaris atau Pembelian.`,
      },
      ko: {
        title: `재고 부족 상품 ${count}건 보충 검토`,
        rationale: `${top}의 잔여 재고는 ${stock}개입니다(최소 기준: ${min}).`,
        action: `재고 또는 구매 메뉴에서 약 ${qty}개 보충 주문을 승인하세요.`,
      },
    };
    return map[lang] || map.en;
  }

  if (kind === 'expenses') {
    const ratio = params.ratio || 0;
    const map: Record<SupportedLanguage, { title: string; rationale: string; action: string }> = {
      en: {
        title: 'Operating Expenses Exceed 65% of Sales',
        rationale: `Recorded expenses represent ${ratio}% of recorded sales revenue in this period.`,
        action: 'Audit your top expense categories and pause non-essential outflows after manager review.',
      },
      sw: {
        title: 'Matumizi ya Uendeshaji Yamezidi 65% ya Mauzo',
        rationale: `Matumizi yaliyorekodiwa ni ${ratio}% ya mapato ya mauzo katika kipindi hiki.`,
        action: 'Kagua aina kuu za matumizi na punguza matumizi yasiyo ya lazima baada ya idhini ya meneja.',
      },
      fr: {
        title: 'Les dépenses dépassent 65 % des ventes',
        rationale: `Les dépenses représentent ${ratio}% du chiffre d’affaires sur cette période.`,
        action: 'Auditez les postes principaux et suspendez les sorties non essentielles après validation.',
      },
      ar: {
        title: 'تجاوزت مصروفات التشغيل 65% من المبيعات',
        rationale: `تمثل المصروفات المسجلة ${ratio}% من إيرادات المبيعات في هذه الفترة.`,
        action: 'راجع فئات المصروفات الكبرى وأوقف النفقات غير الضرورية بعد موافقة المدير.',
      },
      es: {
        title: 'Los gastos operativos superan el 65% de las ventas',
        rationale: `Los gastos registrados representan el ${ratio}% de los ingresos por ventas.`,
        action: 'Audita las categorías principales y pausa salidas no esenciales tras revisión.',
      },
      pt: {
        title: 'Despesas operacionais acima de 65% das vendas',
        rationale: `As despesas registradas representam ${ratio}% da receita de vendas no período.`,
        action: 'Audite as principais categorias e pause saídas não essenciais após revisão.',
      },
      de: {
        title: 'Betriebskosten übersteigen 65 % des Umsatzes',
        rationale: `Die erfassten Ausgaben betragen ${ratio}% des Verkaufsumsatzes in diesem Zeitraum.`,
        action: 'Prüfen Sie Hauptkostenstellen und stoppen Sie unnötige Ausgaben nach Freigabe.',
      },
      zh: {
        title: '运营支出超过销售额的 65%',
        rationale: `本周期已记录的支出占销售收入的 ${ratio}%。`,
        action: '请审查主要支出类别，并在主管确认后暂停非必要开支。',
      },
      ja: {
        title: '営業経費が売上の 65% を超えています',
        rationale: `この期間の記録経費は売上収益の ${ratio}% に達しています。`,
        action: '主要な経費項目を見直し、承認を得て不要な支出を一時停止してください。',
      },
      hi: {
        title: 'परिचालन व्यय बिक्री के 65% से अधिक है',
        rationale: `इस अवधि में दर्ज व्यय बिक्री राजस्व का ${ratio}% है।`,
        action: 'शीर्ष व्यय श्रेणियों की समीक्षा करें और प्रबंधक की मंजूरी से गैर-जरूरी खर्च रोकें।',
      },
      it: {
        title: 'Le spese operative superano il 65% delle vendite',
        rationale: `Le spese registrate rappresentano il ${ratio}% dei ricavi nel periodo.`,
        action: 'Verifica le categorie principali e sospendi le uscite non essenziali.',
      },
      ru: {
        title: 'Операционные расходы превышают 65% продаж',
        rationale: `Зафиксированные расходы составили ${ratio}% от выручки за этот период.`,
        action: 'Проверьте основные статьи затрат и приостановите необязательные траты.',
      },
      tr: {
        title: 'İşletme Giderleri Satışların %65’ini Aştı',
        rationale: `Bu dönemde kaydedilen giderler satış gelirinin %${ratio} kadarını oluşturuyor.`,
        action: 'En büyük gider kalemlerini inceleyin ve yönetici onayıyla gereksiz çıkışları durdurun.',
      },
      id: {
        title: 'Biaya Operasional Melebihi 65% dari Penjualan',
        rationale: `Pengeluaran tercatat mencapai ${ratio}% dari pendapatan penjualan periode ini.`,
        action: 'Audit kategori biaya utama dan hentikan sementara pengeluaran non-esensial.',
      },
      ko: {
        title: '운영 비용이 매출의 65%를 초과했습니다',
        rationale: `해당 기간 기록된 지출이 매출의 ${ratio}%를 차지합니다.`,
        action: '주요 지출 항목을 점검하고 관리자 승인 후 불필요한 지출을 중단하세요.',
      },
    };
    return map[lang] || map.en;
  }

  const openAlerts = params.openAlerts || 0;
  const map: Record<SupportedLanguage, { title: string; rationale: string; action: string }> = {
    en: {
      title: `Review ${openAlerts} Open NEXORA GUARD Alert(s)`,
      rationale: 'Unresolved stock or transaction anomalies require authorized human review (alerts never accuse staff automatically).',
      action: 'Open NEXORA GUARD to verify physical counts and document resolution notes.',
    },
    sw: {
      title: `Kagua Tahadhari ${openAlerts} za NEXORA GUARD Zilizo Wazi`,
      rationale: 'Kasoro za stoo au miamala zinahitaji ukaguzi wa msimamizi (tahadhari hazimtuhumu mfanyakazi moja kwa moja).',
      action: 'Fungua NEXORA GUARD ili kuthibitisha hesabu halisi na kuandika maelezo ya utatuzi.',
    },
    fr: {
      title: `Vérifier ${openAlerts} alerte(s) NEXORA GUARD`,
      rationale: 'Les anomalies de stock ou de transaction nécessitent un contrôle humain (sans accuser automatiquement).',
      action: 'Ouvrez NEXORA GUARD pour vérifier le stock physique et documenter la résolution.',
    },
    ar: {
      title: `مراجعة ${openAlerts} تنبيه(ات) مفتوحة في NEXORA GUARD`,
      rationale: 'تتطلب حالات شذوذ المخزون أو المعاملات مراجعة بشرية مخولة (التنبيهات لا تتهم الموظفين تلقائياً).',
      action: 'افتح NEXORA GUARD للتحقق من الجرد الفعلي وتوثيق ملاحظات الحل.',
    },
    es: {
      title: `Revisar ${openAlerts} alerta(s) de NEXORA GUARD`,
      rationale: 'Las anomalías de inventario o transacciones requieren revisión humana autorizada.',
      action: 'Abre NEXORA GUARD para verificar el conteo físico y documentar la resolución.',
    },
    pt: {
      title: `Revisar ${openAlerts} alerta(s) do NEXORA GUARD`,
      rationale: 'Anomalias de estoque ou transações exigem revisão humana autorizada.',
      action: 'Abra o NEXORA GUARD para conferir o estoque físico e registrar a solução.',
    },
    de: {
      title: `${openAlerts} offene NEXORA GUARD Warnung(en) prüfen`,
      rationale: 'Ungeklärte Bestands- oder Transaktionsabweichungen erfordern manuelle Prüfung.',
      action: 'Öffnen Sie NEXORA GUARD zur Bestandsprüfung und Dokumentation.',
    },
    zh: {
      title: `审查 ${openAlerts} 条 NEXORA GUARD 待处理警报`,
      rationale: '未解决的库存或交易异常需要经授权的人工复核（警报从不自动指责员工）。',
      action: '打开 NEXORA GUARD 核对实物盘点并记录处理说明。',
    },
    ja: {
      title: `未解決の NEXORA GUARD 警告 ${openAlerts} 件を確認`,
      rationale: '在庫や取引の異常には権限者による確認が必要です（従業員を自動的に疑うものではありません）。',
      action: 'NEXORA GUARD を開いて実地棚卸を確認し、対応メモを記録してください。',
    },
    hi: {
      title: `${openAlerts} खुली NEXORA GUARD चेतावनी(यों) की समीक्षा करें`,
      rationale: 'स्टॉक या लेनदेन की विसंगतियों के लिए अधिकृत मानवीय समीक्षा आवश्यक है।',
      action: 'भौतिक गिनती सत्यापित करने और समाधान लिखने के लिए NEXORA GUARD खोलें।',
    },
    it: {
      title: `Esamina ${openAlerts} avviso/i NEXORA GUARD`,
      rationale: 'Le anomalie di magazzino o transazione richiedono revisione umana autorizzata.',
      action: 'Apri NEXORA GUARD per verificare le giacenze fisiche e annotare la soluzione.',
    },
    ru: {
      title: `Проверьте ${openAlerts} открытых оповещений NEXORA GUARD`,
      rationale: 'Отклонения по остаткам или операциям требуют проверки менеджера без обвинений персонала.',
      action: 'Откройте NEXORA GUARD для сверки фактических остатков и фиксации решения.',
    },
    tr: {
      title: `${openAlerts} Açık NEXORA GUARD Uyarısını İncele`,
      rationale: 'Çözülmemiş stok veya işlem anormallikleri yetkili insan incelemesi gerektirir.',
      action: 'Fiziksel sayımı doğrulamak ve çözüm notlarını girmek için NEXORA GUARD’ı açın.',
    },
    id: {
      title: `Tinjau ${openAlerts} Peringatan NEXORA GUARD Terbuka`,
      rationale: 'Anomali stok atau transaksi memerlukan peninjauan manual yang berwenang.',
      action: 'Buka NEXORA GUARD untuk memverifikasi stok fisik dan mencatat penyelesaian.',
    },
    ko: {
      title: `열린 NEXORA GUARD 알림 ${openAlerts}건 검토`,
      rationale: '미해결 재고 또는 거래 이상은 권한 있는 담당자의 확인이 필요합니다.',
      action: 'NEXORA GUARD를 열어 실물 재고를 확인하고 해결 메모를 기록하세요.',
    },
  };
  return map[lang] || map.en;
}

export interface BusinessIntelligenceReport {
  inventory: {
    fastMoving: InventoryIntelligenceItem[];
    slowMoving: InventoryIntelligenceItem[];
    restockQueue: InventoryIntelligenceItem[];
    unusualStockMovementsCount: number;
  };
  forecast: SalesForecastSummary;
  advisor: AdvisorRecommendation[];
  fraudSummary: {
    openAlerts: number;
    stockDiscrepancies: number;
    suspiciousTransactions: number;
    recentFindings: Array<{
      id: string;
      title: string;
      severity: string;
      explanation: string;
    }>;
  };
}

export function computeBusinessIntelligence(params: {
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  stockMovements?: StockMovementRecord[];
  financialTransactions?: FinancialTransactionRecord[];
  securityAlerts?: SecurityAlertRecord[];
  lookbackDays?: number;
  language?: SupportedLanguage;
}): BusinessIntelligenceReport {
  const lookbackDays = Math.max(7, params.lookbackDays || 30);
  const lang = normalizeSupportedLanguage(params.language, 'en');
  const { products, sales, expenses } = params;
  const stockMovements = params.stockMovements || [];
  const securityAlerts = params.securityAlerts || [];

  // 1. Smart Inventory Intelligence
  const unitsSoldByProduct = new Map<string, number>();
  for (const sale of sales) {
    for (const item of sale.items || []) {
      const prev = unitsSoldByProduct.get(item.productId) || 0;
      unitsSoldByProduct.set(item.productId, prev + Number(item.quantity || 0));
    }
  }

  const inventoryItems: InventoryIntelligenceItem[] = products.map((p) => {
    const sold = unitsSoldByProduct.get(p.id) || 0;
    const avgDailySales = Number((sold / lookbackDays).toFixed(2));
    const estimatedDaysToStockout =
      avgDailySales > 0 ? Math.max(0, Math.round(p.quantity / avgDailySales)) : null;

    let velocity: 'fast' | 'steady' | 'slow' = 'slow';
    if (sold >= 10 || avgDailySales >= 0.5) velocity = 'fast';
    else if (sold > 0) velocity = 'steady';

    const minStock = Number(p.minStockLevel ?? 5);
    const targetStock = Math.max(minStock * 2, Math.ceil(avgDailySales * 21));
    const recommendedRestockQty =
      p.quantity <= minStock || (estimatedDaysToStockout !== null && estimatedDaysToStockout <= 14)
        ? Math.max(0, targetStock - p.quantity)
        : 0;

    let status: 'critical' | 'reorder' | 'healthy' | 'overstock' = 'healthy';
    if (p.quantity <= 0 || (estimatedDaysToStockout !== null && estimatedDaysToStockout <= 5)) {
      status = 'critical';
    } else if (recommendedRestockQty > 0) {
      status = 'reorder';
    } else if (velocity === 'slow' && p.quantity > Math.max(20, minStock * 4)) {
      status = 'overstock';
    }

    return {
      productId: p.id,
      name: p.name,
      sku: p.sku,
      currentStock: p.quantity,
      minStock,
      unitsSoldPeriod: sold,
      avgDailySales,
      velocity,
      estimatedDaysToStockout,
      recommendedRestockQty,
      status,
    };
  });

  const fastMoving = [...inventoryItems]
    .filter((i) => i.unitsSoldPeriod > 0)
    .sort((a, b) => b.unitsSoldPeriod - a.unitsSoldPeriod)
    .slice(0, 6);

  const slowMoving = [...inventoryItems]
    .filter((i) => i.velocity === 'slow')
    .sort((a, b) => b.currentStock - a.currentStock)
    .slice(0, 6);

  const restockQueue = [...inventoryItems]
    .filter((i) => i.recommendedRestockQty > 0 || i.status === 'critical')
    .sort((a, b) => (a.estimatedDaysToStockout ?? 999) - (b.estimatedDaysToStockout ?? 999));

  const unusualStockMovementsCount = stockMovements.filter(
    (m) => m.quantityChange <= -10 && m.movementType === 'adjustment',
  ).length;

  // 2. Business Forecasting (Actuals vs AI Estimate with explicit uncertainty)
  const actualTotalSales = sales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
  const actualDailyAverage = lookbackDays > 0 ? actualTotalSales / lookbackDays : 0;

  let trendDirection: 'up' | 'down' | 'stable' | 'insufficient_data' = 'insufficient_data';
  let confidenceLevel: 'high' | 'moderate' | 'low' = 'low';
  let spreadPct = 0.25;

  if (sales.length >= 6) {
    const sortedSales = [...sales].sort((a, b) => (a.saleDate || '').localeCompare(b.saleDate || ''));
    const mid = Math.floor(sortedSales.length / 2);
    const firstHalf = sortedSales.slice(0, mid).reduce((s, x) => s + Number(x.totalAmount || 0), 0);
    const secondHalf = sortedSales.slice(mid).reduce((s, x) => s + Number(x.totalAmount || 0), 0);

    if (secondHalf > firstHalf * 1.08) trendDirection = 'up';
    else if (secondHalf < firstHalf * 0.92) trendDirection = 'down';
    else trendDirection = 'stable';

    confidenceLevel = sales.length >= 20 ? 'high' : 'moderate';
    spreadPct = sales.length >= 20 ? 0.12 : 0.18;
  } else if (sales.length > 0) {
    trendDirection = 'stable';
    confidenceLevel = 'low';
    spreadPct = 0.28;
  }

  const trendMultiplier =
    trendDirection === 'up' ? 1.06 : trendDirection === 'down' ? 0.94 : 1.0;
  const estimatedNext30DaysMid = Math.round(actualDailyAverage * 30 * trendMultiplier);
  const estimatedNext30DaysLow = Math.max(0, Math.round(estimatedNext30DaysMid * (1 - spreadPct)));
  const estimatedNext30DaysHigh = Math.round(estimatedNext30DaysMid * (1 + spreadPct));

  const forecast: SalesForecastSummary = {
    historicalDays: lookbackDays,
    actualTotalSales,
    actualDailyAverage: Math.round(actualDailyAverage),
    estimatedNext30DaysLow,
    estimatedNext30DaysMid,
    estimatedNext30DaysHigh,
    trendDirection,
    confidenceLevel,
    uncertaintyNoteEn: formatForecastNote('en', sales.length, lookbackDays, Math.round(spreadPct * 100)),
    uncertaintyNoteSw: formatForecastNote('sw', sales.length, lookbackDays, Math.round(spreadPct * 100)),
    uncertaintyNote: formatForecastNote(lang, sales.length, lookbackDays, Math.round(spreadPct * 100)),
  };

  // 3. AI Business Advisor Recommendations (grounded in real records)
  const advisor: AdvisorRecommendation[] = [];
  const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  if (sales.length === 0) {
    const enL = localizeBiAdvisor('en', 'starter', {});
    const swL = localizeBiAdvisor('sw', 'starter', {});
    const loc = localizeBiAdvisor(lang, 'starter', {});
    advisor.push({
      id: 'adv-starter',
      category: 'profitability',
      priority: 'high',
      titleEn: enL.title,
      titleSw: swL.title,
      title: loc.title,
      rationaleEn: enL.rationale,
      rationaleSw: swL.rationale,
      rationale: loc.rationale,
      actionEn: enL.action,
      actionSw: swL.action,
      action: loc.action,
      requiresHumanApproval: true,
    });
  }

  if (restockQueue.length > 0) {
    const topItem = restockQueue[0];
    const rParams = {
      restockLen: restockQueue.length,
      topName: topItem.name,
      currentStock: topItem.currentStock,
      minStock: topItem.minStock,
      restockQty: topItem.recommendedRestockQty || topItem.minStock,
    };
    const enL = localizeBiAdvisor('en', 'restock', rParams);
    const swL = localizeBiAdvisor('sw', 'restock', rParams);
    const loc = localizeBiAdvisor(lang, 'restock', rParams);
    advisor.push({
      id: 'adv-restock',
      category: 'inventory',
      priority: topItem.status === 'critical' ? 'high' : 'medium',
      titleEn: enL.title,
      titleSw: swL.title,
      title: loc.title,
      rationaleEn: enL.rationale,
      rationaleSw: swL.rationale,
      rationale: loc.rationale,
      actionEn: enL.action,
      actionSw: swL.action,
      action: loc.action,
      requiresHumanApproval: true,
    });
  }

  if (actualTotalSales > 0 && totalExpenses > actualTotalSales * 0.65) {
    const ratio = Math.round((totalExpenses / actualTotalSales) * 100);
    const enL = localizeBiAdvisor('en', 'expenses', { ratio });
    const swL = localizeBiAdvisor('sw', 'expenses', { ratio });
    const loc = localizeBiAdvisor(lang, 'expenses', { ratio });
    advisor.push({
      id: 'adv-expenses',
      category: 'expenses',
      priority: 'high',
      titleEn: enL.title,
      titleSw: swL.title,
      title: loc.title,
      rationaleEn: enL.rationale,
      rationaleSw: swL.rationale,
      rationale: loc.rationale,
      actionEn: enL.action,
      actionSw: swL.action,
      action: loc.action,
      requiresHumanApproval: true,
    });
  }

  const openAlerts = securityAlerts.filter((a) => a.status === 'open' || a.status === 'investigating');
  if (openAlerts.length > 0) {
    const enL = localizeBiAdvisor('en', 'security', { openAlerts: openAlerts.length });
    const swL = localizeBiAdvisor('sw', 'security', { openAlerts: openAlerts.length });
    const loc = localizeBiAdvisor(lang, 'security', { openAlerts: openAlerts.length });
    advisor.push({
      id: 'adv-security',
      category: 'security',
      priority: 'high',
      titleEn: enL.title,
      titleSw: swL.title,
      title: loc.title,
      rationaleEn: enL.rationale,
      rationaleSw: swL.rationale,
      rationale: loc.rationale,
      actionEn: enL.action,
      actionSw: swL.action,
      action: loc.action,
      requiresHumanApproval: true,
    });
  }

  const stockDiscrepancies = openAlerts.filter((a) => a.category === 'stock_discrepancy').length;
  const suspiciousTransactions = openAlerts.filter(
    (a) =>
      a.category === 'duplicate_transaction' ||
      a.category === 'unusual_cancellation' ||
      a.category === 'price_change' ||
      a.category === 'failed_transactions',
  ).length;

  return {
    inventory: {
      fastMoving,
      slowMoving,
      restockQueue,
      unusualStockMovementsCount,
    },
    forecast,
    advisor,
    fraudSummary: {
      openAlerts: openAlerts.length,
      stockDiscrepancies,
      suspiciousTransactions,
      recentFindings: openAlerts.slice(0, 5).map((a) => ({
        id: a.id,
        title: a.title,
        severity: a.severity,
        explanation: a.explanation,
      })),
    },
  };
}

import {
  Component,
  inject,
  signal,
  computed,
  effect,
  HostListener,
  ViewChild,
  ElementRef,
  DestroyRef,
  afterNextRender,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { httpResource } from '@angular/common/http';
import { PointApiService } from '../../core/api/point-api.service';
import { PolylineApiService } from '../../core/api/polyline-api.service';
import { OverviewApiService } from '../../core/api/overview-api.service';
import { AnnotationApiService } from '../../core/api/annotation-api.service';
import { RasterApiService } from '../../core/api/raster-api.service';
import {
  Point,
  PointRequest,
  BboxQuery,
  Polyline,
  PolylineRequest,
  Vertex,
  LineStyle,
  Overview,
  Annotation,
  RasterImage,
} from '../../core/models';

type Mode = 'view' | 'create' | 'edit' | 'draw';

@Component({
  selector: 'app-map',
  imports: [FormsModule, DecimalPipe],
  templateUrl: './map.component.html',
  styleUrl: './map.component.css',
})
export class MapComponent {
  /** Радиус прилипания к существующей точке в экранных пикселях. */
  readonly SNAP_RADIUS_PX = 15;

  /**
   * Пикселей на метр при масштабе 1:1 (96 DPI — стандарт CSS-пикселей).
   * 96 DPI — это стандарт CSS (1 дюйм = 96 px), поэтому экранный масштаб
   * считаем именно от него: 1 м = 1000 мм, 1 мм = 96 / 25.4 px.
   */
  private readonly PX_PER_M_AT_1_1 = (96 / 25.4) * 1000;

  /** Минимальный зум (сильно отдалённый вид). */
  private readonly MIN_ZOOM = 1e-7;

  /** Максимальный зум (сильно приближенный вид). */
  private readonly MAX_ZOOM = 1e9;

  /** Дефолтный цвет линии, если стиль не задан. */
  private readonly DEFAULT_STROKE = '#38a169';

  /** Дефолтная толщина линии, если стиль не задан (25 = 0.25 мм). */
  private readonly DEFAULT_LINEWEIGHT = 25;

  /** Минимальный размер шрифта надписи в экранных пикселях. */
  private readonly MIN_TEXT_PX = 10;

  /** Дефолтный цвет надписи, если в DXF цвет не задан. */
  private readonly DEFAULT_TEXT_COLOR = '#2d3748';

  /** Прозрачность заливки замкнутой полилинии (площади/подложки). */
  private readonly AREA_FILL_OPACITY = 0.28;

  /** Стандартные цвета AutoCAD ACI 1..9. */
  private readonly ACI_BASE: Record<number, string> = {
    1: '#FF0000',
    2: '#FFFF00',
    3: '#00FF00',
    4: '#00FFFF',
    5: '#0000FF',
    6: '#FF00FF',
    7: '#FFFFFF',
    8: '#808080',
    9: '#C0C0C0',
  };

  /** Стандартные паттерны штрихов AutoCAD (в единицах чертежа). */
  private readonly LINETYPE_PATTERNS: Record<string, number[]> = {
    CONTINUOUS: [],
    DASHED: [12.7, 6.35],
    HIDDEN: [6.35, 3.175],
    CENTER: [31.75, 6.35, 6.35, 6.35],
    PHANTOM: [31.75, 6.35, 6.35, 6.35, 6.35, 6.35],
    DOT: [0.0, 6.35],
    DASHDOT: [12.7, 6.35, 0.0, 6.35],
    BORDER: [12.7, 6.35, 12.7, 6.35],
    DIVIDE: [12.7, 6.35, 6.35, 6.35],
  };

  readonly linetypeOptions = [
    'CONTINUOUS',
    'DASHED',
    'HIDDEN',
    'CENTER',
    'PHANTOM',
    'DOT',
    'DASHDOT',
    'BORDER',
    'DIVIDE',
  ];

  readonly lineweightOptions = [
    0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200,
  ];

  private readonly api = inject(PointApiService);
  private readonly polyApi = inject(PolylineApiService);
  private readonly overviewApi = inject(OverviewApiService);
  private readonly annotationApi = inject(AnnotationApiService);
  private readonly rasterApi = inject(RasterApiService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;
  @ViewChild('mapContainer', { static: true }) mapContainerRef!: ElementRef<HTMLDivElement>;
  @ViewChild('mapSection', { static: true }) mapSectionRef!: ElementRef<HTMLDivElement>;

  // ---------- Размеры viewBox (в CSS-пикселях) ----------
  readonly viewBoxW = signal(800);
  readonly viewBoxH = signal(600);

  /** Флаг: ResizeObserver уже установил размеры контейнера. */
  private readonly viewBoxReady = signal(false);

  // ---------- Карта ----------
  readonly centerX = signal(350);
  readonly centerY = signal(300);
  readonly zoom = signal(1);

  /** Признак того, что пользователь уже взаимодействовал с картой. */
  private readonly userInteracted = signal(false);

  // ---------- UI-состояние ----------
  readonly mode = signal<Mode>('view');
  readonly selectedId = signal<number | null>(null);
  readonly selectedPolylineId = signal<number | null>(null);
  readonly form = signal<PointRequest>(this.emptyForm());
  readonly polyForm = signal<PolylineRequest>(this.emptyPolyForm());
  readonly drawVertices = signal<Vertex[]>([]);
  readonly cursorGeo = signal<Vertex | null>(null);
  readonly snapPoint = signal<Point | null>(null);
  readonly saving = signal(false);
  readonly actionError = signal<string | null>(null);

  // ---------- Bbox + debounce ----------
  readonly currentBbox = computed<BboxQuery>(() => {
    const cx = this.centerX();
    const cy = this.centerY();
    const z = this.zoom();
    const halfW = this.viewBoxW() / 2 / z;
    const halfH = this.viewBoxH() / 2 / z;
    return {
      minX: cx - halfW,
      maxX: cx + halfW,
      minY: cy - halfH,
      maxY: cy + halfH,
      limit: 5000,
    };
  });

  private readonly debouncedBbox = signal<BboxQuery>(this.currentBbox());

  /** Флаг: карта уже спозиционирована (overview или фолбэк) — можно грузить точки. */
  private readonly positioned = signal(false);

  private readonly pointsResource = httpResource<Point[]>(
    () => (this.positioned() ? this.api.bboxUrl(this.debouncedBbox()) : undefined),
    { defaultValue: [] },
  );

  private readonly polylinesResource = httpResource<Polyline[]>(() => this.polyApi.listUrl, {
    defaultValue: [],
  });

  private readonly annotationsResource = httpResource<Annotation[]>(
    () => this.annotationApi.listUrl,
    { defaultValue: [] },
  );

  private readonly rastersResource = httpResource<RasterImage[]>(
    () => this.rasterApi.listUrl,
    { defaultValue: [] },
  );

  private readonly overviewResource = httpResource<Overview | null>(
    () => this.overviewApi.listUrl,
    { defaultValue: null },
  );

  /** Флаг: карта уже спозиционирована по самому плотному тайлу. */
  private overviewApplied = false;

  /** Флаг первичной загрузки данных (overview + линии + точки). */
  readonly initialLoading = signal(true);

  /** Флаг: карта в полноэкранном режиме. */
  readonly isFullscreen = signal(false);

  readonly points = computed(() => this.pointsResource.value() ?? []);
  readonly polylines = computed(() => this.polylinesResource.value() ?? []);
  readonly annotations = computed(() => this.annotationsResource.value() ?? []);
  readonly rasters = computed(() => this.rastersResource.value() ?? []);
  readonly loading = computed(() => this.pointsResource.isLoading());
  readonly error = computed(() => this.actionError() ?? this.resourceError());

  readonly selectedPoint = computed<Point | null>(() => {
    const id = this.selectedId();
    return id === null ? null : (this.points().find((p) => p.id === id) ?? null);
  });

  readonly selectedPolyline = computed<Polyline | null>(() => {
    const id = this.selectedPolylineId();
    return id === null ? null : (this.polylines().find((l) => l.id === id) ?? null);
  });

  readonly polyFormColor = computed(() => this.resolveStroke(this.polyForm().style));
  readonly polyFormLinetype = computed(() => this.polyForm().style?.linetype ?? 'CONTINUOUS');
  readonly polyFormLineweight = computed(
    () => this.polyForm().style?.lineweight ?? this.DEFAULT_LINEWEIGHT,
  );

  readonly draftPointsAttr = computed(() => {
    const verts = this.drawVertices();
    const preview = this.cursorGeo();
    const list = preview ? [...verts, preview] : verts;
    if (list.length === 0) return '';
    return list
      .map((v) => `${this.geodeticToScreenX(v.x)},${this.geodeticToScreenY(v.y)}`)
      .join(' ');
  });

  // ---------- Масштаб ----------

  readonly currentScale = computed(() => {
    const z = this.zoom();
    if (!Number.isFinite(z) || z <= 0) return 0;
    const s = this.PX_PER_M_AT_1_1 / z;
    if (s < 10) return +s.toFixed(3);
    return Math.round(s);
  });

  applyScale(scaleN: number): void {
    if (!Number.isFinite(scaleN) || scaleN <= 0) return;

    const newZoom = this.PX_PER_M_AT_1_1 / scaleN;
    this.zoom.set(Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, newZoom)));

    if (!this.userInteracted()) {
      const bounds = this.computeDataBounds();
      if (bounds) {
        this.centerX.set((bounds.minX + bounds.maxX) / 2);
        this.centerY.set((bounds.minY + bounds.maxY) / 2);
      }
    }

    this.userInteracted.set(true);
  }

  onScaleChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const v = Number(input.value);
    if (Number.isFinite(v) && v > 0) {
      this.applyScale(v);
    }
    input.value = String(this.currentScale());
  }

  // ---------- Адаптивная сетка (топографическая разбивка) ----------

  /**
   * Стандартные топографические масштабы и шаг координатной/километровой
   * сетки на местности (м). Планы 1:500–1:5000 — сетка через 10 см листа;
   * карты 1:10 000 и мельче — километровая сетка (1, 2, 4, 10, 20 км).
   */
  private static readonly TOPO_SCALES: ReadonlyArray<readonly [number, number]> = [
    [500, 50],
    [1000, 100],
    [2000, 200],
    [5000, 500],
    [10_000, 1_000],
    [25_000, 1_000],
    [50_000, 1_000],
    [100_000, 2_000],
    [200_000, 4_000],
    [500_000, 10_000],
    [1_000_000, 20_000],
  ];

  /** Стандартный ряд «1-2-5» для шага сетки (м) за пределами таблицы. */
  private static readonly GRID_STEPS: readonly number[] = [
    1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3,
    1e-2, 2e-2, 5e-2, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500,
    1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000,
    1_000_000, 2_000_000, 5_000_000, 10_000_000, 20_000_000, 50_000_000,
    100_000_000, 200_000_000, 500_000_000, 1_000_000_000,
  ];

  private readonly gridStep = computed<number>(() => {
    return this.gridStepForScale(this.currentScale());
  });

  /** Шаг координатной сетки (м) для заданного масштаба 1:N. */
  private gridStepForScale(scale: number): number {
    const table = MapComponent.TOPO_SCALES;

    // Крупнее 1:500 (до 1:1) стандартного плана нет — сетка через ~10 см.
    if (scale < table[0][0]) {
      return MapComponent.niceStep(scale / 10);
    }

    const last = table[table.length - 1];

    // Мельче 1:1 000 000 — продолжаем километровый ряд (сетка через 2 см).
    if (scale > last[0]) {
      return MapComponent.niceStep(scale * (last[1] / last[0]));
    }

    // Внутри таблицы берём шаг ближайшего стандартного масштаба — сетка
    // плавно «переключается» между стандартными ступенями.
    let best = table[0];
    let bestDist = Math.abs(scale - best[0]);
    for (const entry of table) {
      const dist = Math.abs(scale - entry[0]);
      if (dist < bestDist) {
        bestDist = dist;
        best = entry;
      }
    }
    return best[1];
  }

  /** Наименьшее значение из ряда «1-2-5», не меньшее raw. */
  private static niceStep(raw: number): number {
    const steps = MapComponent.GRID_STEPS;
    for (const s of steps) if (s >= raw) return s;
    return steps[steps.length - 1];
  }

  readonly gridX = computed(() => {
    const b = this.debouncedBbox();
    const step = this.gridStep();
    const start = Math.floor(b.minX / step) * step;
    const end = Math.ceil(b.maxX / step) * step;
    const arr: number[] = [];
    for (let x = start; x <= end; x += step) arr.push(x);
    return arr;
  });

  readonly gridY = computed(() => {
    const b = this.debouncedBbox();
    const step = this.gridStep();
    const start = Math.floor(b.minY / step) * step;
    const end = Math.ceil(b.maxY / step) * step;
    const arr: number[] = [];
    for (let y = start; y <= end; y += step) arr.push(y);
    return arr;
  });

  readonly visibleBboxLabel = computed(() => {
    const b = this.debouncedBbox();
    return `X [${b.minX.toFixed(0)}..${b.maxX.toFixed(0)}] · Y [${b.minY.toFixed(0)}..${b.maxY.toFixed(0)}]`;
  });

  // pan/drag
  private dragging = false;
  private wasDrag = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartCenterX = 0;
  private dragStartCenterY = 0;
  private readonly dragThreshold = 3;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const b = this.currentBbox();
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.debouncedBbox.set(b), 200);
    });

    // Первичное позиционирование: центрируемся на самом плотном тайле (где
    // больше всего точек и линий) и вписываем границы его данных. Если
    // плотных тайлов нет — вписываем общие границы всех данных.
    effect(() => {
      const overview = this.overviewResource.value();
      if (!overview || this.overviewApplied) return;
      if (this.userInteracted() || !this.viewBoxReady()) return;

      const bounds = overview.topTiles[0]?.bounds ?? overview.bounds ?? null;
      if (!bounds) return;
      if (
        !Number.isFinite(bounds.minX) ||
        !Number.isFinite(bounds.maxX) ||
        !Number.isFinite(bounds.minY) ||
        !Number.isFinite(bounds.maxY)
      ) {
        return; // недопустимые границы (NaN/Infinity) — пропускаем позиционирование
      }

      this.overviewApplied = true;

      const w = Math.max(bounds.maxX - bounds.minX, 1e-9);
      const h = Math.max(bounds.maxY - bounds.minY, 1e-9);
      const padding = 1.1;
      const zoomX = this.viewBoxW() / (w * padding);
      const zoomY = this.viewBoxH() / (h * padding);

      this.centerX.set((bounds.minX + bounds.maxX) / 2);
      this.centerY.set((bounds.minY + bounds.maxY) / 2);
      this.zoom.set(
        Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, Math.min(zoomX, zoomY))),
      );

      // Сразу фиксируем bbox по новым центру/зуму и разрешаем загрузку точек —
      // первый bbox-запрос уходит уже по корректной области (без пустого).
      this.debouncedBbox.set(this.currentBbox());
      this.positioned.set(true);
    });

    // Если overview упал с ошибкой — разрешаем грузить точки по дефолтному
    // bbox, чтобы фолбэк ниже мог их вписать.
    effect(() => {
      if (this.overviewResource.error() && !this.positioned()) {
        this.positioned.set(true);
      }
    });

    // Фолбэк: если overview не пришёл (или в нём нет данных), при появлении
    // данных вписываем их в экран.
    effect(() => {
      if (this.overviewApplied) return;
      const poly = this.polylines();
      const pts = this.points();
      if (this.userInteracted()) return;
      if (!this.viewBoxReady()) return;
      if (poly.length === 0 && pts.length === 0
          && this.annotations().length === 0 && this.rasters().length === 0) return;

      const b = this.currentBbox();
      const bounds = this.computeDataBounds();
      if (!bounds) return;

      const allVisible =
        bounds.minX >= b.minX &&
        bounds.maxX <= b.maxX &&
        bounds.minY >= b.minY &&
        bounds.maxY <= b.maxY;

      if (!allVisible) {
        this.fitToBounds();
        this.debouncedBbox.set(this.currentBbox());
        this.positioned.set(true);
      }
    });

    // Скрываем полноэкранный спиннер, когда первичная загрузка завершилась.
    effect(() => {
      if (!this.initialLoading()) return;
      if (this.overviewResource.isLoading() || this.polylinesResource.isLoading()) return;
      if (this.positioned() && this.pointsResource.isLoading()) return;
      this.initialLoading.set(false);
    });

    afterNextRender(() => {
      const el = this.mapContainerRef.nativeElement;
      const ro = new ResizeObserver((entries) => {
        const r = entries[0].contentRect;
        this.viewBoxW.set(Math.max(1, Math.round(r.width)));
        this.viewBoxH.set(Math.max(1, Math.round(r.height)));
        this.viewBoxReady.set(true);
      });
      ro.observe(el);
      this.destroyRef.onDestroy(() => ro.disconnect());
    });
  }

  // ---------- Преобразования координат ----------

  geodeticToScreenX(gx: number): number {
    return (gx - this.centerX()) * this.zoom() + this.viewBoxW() / 2;
  }

  geodeticToScreenY(gy: number): number {
    return this.viewBoxH() / 2 - (gy - this.centerY()) * this.zoom();
  }

  screenToGeodeticX(sx: number): number {
    return (sx - this.viewBoxW() / 2) / this.zoom() + this.centerX();
  }

  screenToGeodeticY(sy: number): number {
    return (this.viewBoxH() / 2 - sy) / this.zoom() + this.centerY();
  }

  // ---------- Стили линий (DXF → SVG) ----------

  resolveStroke(style?: LineStyle | null): string {
    if (!style) return this.DEFAULT_STROKE;
    if (style.trueColor) return style.trueColor;
    if (style.aciColor) {
      const hex = this.aciToHex(style.aciColor);
      if (hex) return hex;
    }
    return this.DEFAULT_STROKE;
  }

  resolveStrokeWidth(style?: LineStyle | null): number {
    const lw = style?.lineweight ?? this.DEFAULT_LINEWEIGHT;
    const mm = lw / 100;
    const px = mm * 3.78;
    return Math.max(1, px);
  }

  resolveDashArray(style?: LineStyle | null): string | null {
    if (!style?.linetype) return null;
    const pattern = this.LINETYPE_PATTERNS[style.linetype.toUpperCase()];
    if (!pattern || pattern.length === 0) return null;
    const scale = style.linetypeScale ?? 1;
    return pattern.map((v) => (v * scale).toFixed(2)).join(' ');
  }

  private aciToHex(aci: number): string | null {
    if (aci < 1 || aci > 255) return null;
    if (aci <= 9) return this.ACI_BASE[aci] ?? null;
    if (aci >= 250) {
      const grey = [51, 91, 132, 173, 214, 255][aci - 250];
      const hex = grey.toString(16).padStart(2, '0');
      return `#${hex}${hex}${hex}`;
    }
    const idx = aci - 10;
    const hue = Math.floor(idx / 10) * 15;
    const shade = idx % 10;
    const table: [number, number][] = [
      [100, 50],
      [100, 100],
      [75, 100],
      [50, 100],
      [25, 100],
      [100, 40],
      [80, 60],
      [60, 80],
      [50, 60],
      [40, 80],
    ];
    const [sat, lum] = table[shade];
    return this.hslToHex(hue, sat, lum);
  }

  private hslToHex(h: number, s: number, l: number): string {
    const sn = s / 100;
    const ln = l / 100;
    const k = (n: number) => (n + h / 30) % 12;
    const a = sn * Math.min(ln, 1 - ln);
    const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const toHex = (x: number) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0');
    return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
  }

  // ---------- Атрибуты для конкретной линии ----------

  polylineStrokeColor(pl: Polyline): string {
    return pl.id === this.selectedPolylineId() ? '#f56565' : this.resolveStroke(pl.style);
  }

  polylineStrokeWidth(pl: Polyline): number {
    const base = this.resolveStrokeWidth(pl.style);
    return pl.id === this.selectedPolylineId() ? base + 1 : base;
  }

  polylineDashArray(pl: Polyline): string | null {
    return this.resolveDashArray(pl.style);
  }

  /**
   * Цвет заливки замкнутой полилинии (площади) — совпадает с цветом контура.
   * При выборе линии заливка остаётся «родного» цвета, а контур подсвечивается.
   */
  polylineFillColor(pl: Polyline): string {
    return this.resolveStroke(pl.style);
  }

  /** Прозрачность заливки замкнутой полилинии (площади/подложки). */
  polylineFillOpacity(): number {
    return this.AREA_FILL_OPACITY;
  }

  polylinePointsAttr(pl: Polyline): string {
    if (!pl.vertices || pl.vertices.length === 0) return '';
    return pl.vertices
      .map((v) => `${this.geodeticToScreenX(v.x)},${this.geodeticToScreenY(v.y)}`)
      .join(' ');
  }

  // ---------- Надписи (TEXT / MTEXT) и растровые подложки (IMAGE) ----------

  /** Размер шрифта надписи в экранных пикселях (масштабируется с зумом). */
  annotationFontSize(a: Annotation): number {
    const base = (a.height ?? 2.5) * this.zoom();
    return Math.max(base, this.MIN_TEXT_PX);
  }

  /**
   * Угол поворота надписи на экране. Ось Y на экране отражена относительно
   * геодезической, поэтому CAD-поворот (против часовой) инвертируется.
   */
  annotationRotation(a: Annotation): number {
    return -(a.rotation ?? 0);
  }

  /** Цвет надписи. */
  annotationColor(a: Annotation): string {
    return a.color ?? this.DEFAULT_TEXT_COLOR;
  }

  /** Текст надписи: переносы строк заменяем пробелом (SVG не делает tspans). */
  annotationText(a: Annotation): string {
    return (a.content ?? '').replace(/\s*\n\s*/g, ' ');
  }

  /** Точки рамки растровой подложки для SVG-атрибута points. */
  rasterPointsAttr(r: RasterImage): string {
    if (!r.vertices || r.vertices.length === 0) return '';
    return r.vertices
      .map((v) => `${this.geodeticToScreenX(v.x)},${this.geodeticToScreenY(v.y)}`)
      .join(' ');
  }

  // ---------- Zoom to fit ----------

  private computeDataBounds(): { minX: number; maxX: number; minY: number; maxY: number } | null {
    let minX = Infinity,
      maxX = -Infinity;
    let minY = Infinity,
      maxY = -Infinity;
    let hasData = false;

    for (const p of this.points()) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      hasData = true;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    for (const pl of this.polylines()) {
      if (!pl.vertices) continue;
      for (const v of pl.vertices) {
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
        hasData = true;
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
    }

    for (const a of this.annotations()) {
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) continue;
      hasData = true;
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.y > maxY) maxY = a.y;
    }

    for (const r of this.rasters()) {
      if (!r.vertices) continue;
      for (const v of r.vertices) {
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
        hasData = true;
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
    }

    return hasData ? { minX, maxX, minY, maxY } : null;
  }

  private fitToBounds(): void {
    const bounds = this.computeDataBounds();
    if (!bounds) return;

    const w = Math.max(bounds.maxX - bounds.minX, 1e-9);
    const h = Math.max(bounds.maxY - bounds.minY, 1e-9);
    const padding = 1.1;

    const zoomX = this.viewBoxW() / (w * padding);
    const zoomY = this.viewBoxH() / (h * padding);
    const newZoom = Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, Math.min(zoomX, zoomY)));

    this.centerX.set((bounds.minX + bounds.maxX) / 2);
    this.centerY.set((bounds.minY + bounds.maxY) / 2);
    this.zoom.set(newZoom);
  }

  zoomToFit(): void {
    this.fitToBounds();
    this.userInteracted.set(true);
  }

  // ---------- Snap / курсор ----------

  private findSnapPoint(sx: number, sy: number): Point | null {
    let best: Point | null = null;
    let bestDist = this.SNAP_RADIUS_PX;

    for (const p of this.points()) {
      const px = this.geodeticToScreenX(p.x);
      const py = this.geodeticToScreenY(p.y);
      const dist = Math.hypot(px - sx, py - sy);
      if (dist <= bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best;
  }

  private updateDrawCursor(e: MouseEvent): void {
    if (this.mode() !== 'draw' || this.dragging) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const svgPt = this.eventToViewBox(e);
    if (!svgPt) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const inside =
      svgPt.x >= 0 && svgPt.x <= this.viewBoxW() && svgPt.y >= 0 && svgPt.y <= this.viewBoxH();

    if (!inside) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const snap = this.findSnapPoint(svgPt.x, svgPt.y);
    if (snap) {
      this.snapPoint.set(snap);
      this.cursorGeo.set({ x: snap.x, y: snap.y, z: snap.z ?? 0 });
      return;
    }

    this.snapPoint.set(null);
    this.cursorGeo.set({
      x: +this.screenToGeodeticX(svgPt.x).toFixed(2),
      y: +this.screenToGeodeticY(svgPt.y).toFixed(2),
      z: 0,
    });
  }

  private addDrawVertex(v: Vertex): void {
    const existing = this.drawVertices();
    const last = existing[existing.length - 1];
    if (last && this.sameVertex(last, v)) return;

    if (existing.length >= 3 && this.sameVertex(existing[0], v)) {
      this.polyForm.update((f) => ({ ...f, closed: true }));
      return;
    }

    this.drawVertices.set([...existing, v]);
  }

  private sameVertex(a: Vertex, b: Vertex): boolean {
    const eps = 1e-6;
    return Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.z - b.z) < eps;
  }

  private normalizeVertices(vertices: Vertex[], closed: boolean): Vertex[] {
    if (!closed || vertices.length < 2) return vertices;
    const first = vertices[0];
    const last = vertices[vertices.length - 1];
    if (this.sameVertex(first, last)) {
      return vertices.slice(0, -1);
    }
    return vertices;
  }

  // ---------- Zoom / pan ----------

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gxBefore = this.screenToGeodeticX(svgPt.x);
    const gyBefore = this.screenToGeodeticY(svgPt.y);

    const newZoom = Math.max(
      this.MIN_ZOOM,
      Math.min(this.MAX_ZOOM, this.zoom() * (e.deltaY < 0 ? 1.2 : 1 / 1.2)),
    );
    this.zoom.set(newZoom);
    this.userInteracted.set(true);

    this.centerX.set(gxBefore - (svgPt.x - this.viewBoxW() / 2) / newZoom);
    this.centerY.set(gyBefore + (svgPt.y - this.viewBoxH() / 2) / newZoom);

    this.updateDrawCursor(e);
  }

  zoomIn(): void {
    this.zoom.update((z) => Math.min(this.MAX_ZOOM, z * 1.5));
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
    this.userInteracted.set(true);
  }

  zoomOut(): void {
    this.zoom.update((z) => Math.max(this.MIN_ZOOM, z / 1.5));
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
    this.userInteracted.set(true);
  }

  resetZoom(): void {
    this.zoom.set(1);
    this.centerX.set(350);
    this.centerY.set(300);
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
    this.userInteracted.set(true);
  }

  onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    this.userInteracted.set(true);
    this.dragging = true;
    this.wasDrag = false;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.dragStartCenterX = this.centerX();
    this.dragStartCenterY = this.centerY();
  }

  @HostListener('window:mousemove', ['$event'])
  onMouseMove(e: MouseEvent): void {
    if (this.dragging) {
      const dx = e.clientX - this.dragStartX;
      const dy = e.clientY - this.dragStartY;

      if (Math.abs(dx) > this.dragThreshold || Math.abs(dy) > this.dragThreshold) {
        this.wasDrag = true;
      }

      this.centerX.set(this.dragStartCenterX - dx / this.zoom());
      this.centerY.set(this.dragStartCenterY + dy / this.zoom());
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    this.updateDrawCursor(e);
  }

  @HostListener('window:mouseup')
  onMouseUp(): void {
    this.dragging = false;
  }

  onMapMouseLeave(): void {
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
  }

  // ---------- Клик по карте ----------

  onMapClick(e: MouseEvent): void {
    if (this.wasDrag) {
      this.wasDrag = false;
      return;
    }
    if (this.mode() === 'edit') return;

    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gx = +this.screenToGeodeticX(svgPt.x).toFixed(2);
    const gy = +this.screenToGeodeticY(svgPt.y).toFixed(2);

    if (this.mode() === 'create') {
      this.form.update((f) => ({ ...f, x: gx, y: gy }));
    } else if (this.mode() === 'draw') {
      const snap = this.findSnapPoint(svgPt.x, svgPt.y);
      if (snap) {
        this.addDrawVertex({ x: snap.x, y: snap.y, z: snap.z ?? 0 });
      } else {
        this.addDrawVertex({ x: gx, y: gy, z: 0 });
      }
      this.updateDrawCursor(e);
    } else {
      this.form.set({ ...this.emptyForm(), x: gx, y: gy });
      this.selectedId.set(null);
      this.selectedPolylineId.set(null);
      this.mode.set('create');
    }
  }

  // ---------- Клик по точке ----------

  onPointClick(p: Point, e: MouseEvent): void {
    if (this.mode() === 'draw') return;
    if (this.wasDrag) return;

    e.stopPropagation();

    if (this.mode() === 'create') {
      this.form.update((f) => ({ ...f, x: p.x, y: p.y, z: p.z ?? 0 }));
      return;
    }

    this.selectedId.set(p.id);
    this.selectedPolylineId.set(null);
    this.mode.set('edit');
    this.form.set({
      number: p.number,
      name: p.name ?? '',
      description: p.description ?? '',
      x: p.x,
      y: p.y,
      z: p.z ?? 0,
    });
  }

  // ---------- Клик по линии ----------

  onPolylineClick(pl: Polyline, e: MouseEvent): void {
    if (this.mode() === 'draw') return;
    if (this.wasDrag) return;

    e.stopPropagation();
    if (this.mode() === 'create') return;

    this.selectedPolylineId.set(pl.id);
    this.selectedId.set(null);
    this.polyForm.set({
      name: pl.name,
      description: pl.description ?? '',
      closed: pl.closed,
      vertices: (pl.vertices ?? []).map((v) => ({ ...v })),
      style: pl.style ? { ...pl.style } : this.defaultLineStyle(),
    });
    this.mode.set('edit');
  }

  // ---------- Режим рисования ----------

  startDrawLine(): void {
    this.cancelForm();
    this.drawVertices.set([]);
    this.polyForm.set(this.emptyPolyForm());
    this.mode.set('draw');
  }

  finishDrawLine(): void {
    if (this.drawVertices().length < 2) {
      this.actionError.set('Нужно минимум 2 вершины, чтобы создать линию');
      return;
    }
    void this.savePolyline();
  }

  undoDrawVertex(): void {
    this.drawVertices.update((arr) => arr.slice(0, -1));
  }

  updateStyleLinetype(linetype: string): void {
    this.polyForm.update((f) => ({
      ...f,
      style: { ...(f.style ?? this.defaultLineStyle()), linetype },
    }));
  }

  updateStyleColor(hex: string): void {
    this.polyForm.update((f) => ({
      ...f,
      style: { ...(f.style ?? this.defaultLineStyle()), trueColor: hex, aciColor: null },
    }));
  }

  updateStyleLineweight(lineweight: number): void {
    this.polyForm.update((f) => ({
      ...f,
      style: { ...(f.style ?? this.defaultLineStyle()), lineweight },
    }));
  }

  cancelForm(): void {
    this.form.set(this.emptyForm());
    this.polyForm.set(this.emptyPolyForm());
    this.drawVertices.set([]);
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
    this.selectedId.set(null);
    this.selectedPolylineId.set(null);
    this.mode.set('view');
    this.actionError.set(null);
  }

  // ---------- Сохранение ----------

  async saveForm(): Promise<void> {
    if (this.saving()) return;
    if (!this.form().number?.trim()) {
      this.actionError.set('Укажите номер точки');
      return;
    }
    this.saving.set(true);
    this.actionError.set(null);

    try {
      const req = this.form();
      if (this.mode() === 'create') {
        await this.api.create(req);
      } else {
        await this.api.update(this.selectedId()!, req);
      }
      this.cancelForm();
      this.pointsResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка сохранения точки'));
    } finally {
      this.saving.set(false);
    }
  }

  async savePolyline(): Promise<void> {
    if (this.saving()) return;

    if (!this.polyForm().name?.trim()) {
      this.actionError.set('Укажите название линии');
      return;
    }

    this.saving.set(true);
    this.actionError.set(null);

    try {
      if (this.mode() === 'draw') {
        const closed = Boolean(this.polyForm().closed);
        const vertices = this.normalizeVertices(this.drawVertices(), closed);
        const req: PolylineRequest = {
          ...this.polyForm(),
          closed,
          vertices,
        };
        await this.polyApi.create(req);
      } else if (this.selectedPolylineId() !== null) {
        const closed = Boolean(this.polyForm().closed);
        const vertices = this.normalizeVertices(this.polyForm().vertices, closed);
        await this.polyApi.update(this.selectedPolylineId()!, {
          ...this.polyForm(),
          closed,
          vertices,
        });
      }
      this.cancelForm();
      this.polylinesResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка сохранения линии'));
    } finally {
      this.saving.set(false);
    }
  }

  async deletePoint(p: Point, e: Event): Promise<void> {
    e.stopPropagation();
    if (!confirm(`Удалить точку №${p.number}?`)) return;

    try {
      await this.api.delete(p.id);
      if (this.selectedId() === p.id) this.cancelForm();
      this.pointsResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка удаления точки'));
    }
  }

  async deletePolyline(pl: Polyline, e: Event): Promise<void> {
    e.stopPropagation();
    if (!confirm(`Удалить линию «${pl.name}»?`)) return;

    try {
      await this.polyApi.delete(pl.id);
      if (this.selectedPolylineId() === pl.id) this.cancelForm();
      this.polylinesResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка удаления линии'));
    }
  }

  // ---------- Клавиатура ----------

  @HostListener('document:keydown.escape')
  onEsc(): void {
    // В полноэкранном режиме ESC закрывает его (нативно) — форму не трогаем.
    if (document.fullscreenElement) return;
    if (this.mode() !== 'view') this.cancelForm();
  }

  @HostListener('document:keydown.control.enter')
  onCtrlEnter(): void {
    if (this.mode() === 'view') return;
    if (this.mode() === 'draw') {
      this.finishDrawLine();
    } else {
      void this.saveForm();
    }
  }

  // ---------- Полноэкранный режим и печать ----------

  toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void this.mapSectionRef.nativeElement.requestFullscreen();
    }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen.set(!!document.fullscreenElement);
  }

  @HostListener('document:keydown', ['$event'])
  onFullscreenKeydown(e: KeyboardEvent): void {
    // F11 в полноэкранном режиме — выходим из него (ESC закрывает нативно).
    if (e.key === 'F11' && document.fullscreenElement) {
      e.preventDefault();
      void document.exitFullscreen();
    }
  }

  printMap(): void {
    window.print();
  }

  // ---------- helpers ----------

  private emptyForm(): PointRequest {
    return { number: '', name: '', description: '', x: 0, y: 0, z: 0 };
  }

  private emptyPolyForm(): PolylineRequest {
    return {
      name: '',
      description: '',
      closed: false,
      vertices: [],
      style: this.defaultLineStyle(),
    };
  }

  private defaultLineStyle(): LineStyle {
    return {
      linetype: 'CONTINUOUS',
      aciColor: null,
      trueColor: this.DEFAULT_STROKE,
      lineweight: this.DEFAULT_LINEWEIGHT,
      linetypeScale: 1,
    };
  }

  private eventToViewBox(e: MouseEvent): DOMPoint | null {
    const svg = this.svgRef.nativeElement;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    return pt.matrixTransform(ctm.inverse());
  }

  private resourceError(): string | null {
    const e = this.pointsResource.error();
    if (!e) return null;
    return e.message ?? 'Не удалось загрузить данные';
  }

  private errMessage(err: unknown, fallback: string): string {
    const anyErr = err as { error?: { title?: string; message?: string }; message?: string };
    return anyErr?.error?.title ?? anyErr?.error?.message ?? anyErr?.message ?? fallback;
  }
}

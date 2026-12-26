/** Точка геодезической карты. */
export interface Point {
  id: number;
  number: string;
  name: string;
  description: string;
  /** Геодезическая X (восток). */
  x: number;
  /** Геодезическая Y (север, растёт вверх). */
  y: number;
  /** Геодезическая Z (высота). */
  z: number;
  tileX: number;
  tileY: number;
  createdAt: string;
  updatedAt: string;
}

/** Запрос на создание/обновление точки. */
export interface PointRequest {
  number: string;
  name: string;
  description: string;
  x: number;
  y: number;
  z: number;
}

/** Прямоугольник в геодезических координатах. */
export interface BboxQuery {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  limit?: number;
}

/** Вершина линии. */
export interface Vertex {
  x: number;
  y: number;
  z: number;
}

/**
 * Стиль линии в терминах AutoCAD/DXF.
 * Все поля опциональны — при null применяется дефолт при рендере.
 */
export interface LineStyle {
  /** Тип линии: 'CONTINUOUS', 'DASHED', 'HIDDEN', 'CENTER', 'PHANTOM', 'DOT' ... */
  linetype: string | null;
  /** Индекс цвета AutoCAD (1..255). */
  aciColor: number | null;
  /** Цвет #RRGGBB; приоритетнее aciColor. */
  trueColor: string | null;
  /** Толщина в 1/100 мм (25 = 0.25 мм). */
  lineweight: number | null;
  /** Множитель паттерна штрихов. */
  linetypeScale: number | null;
}

/** Линия (полилиния). */
export interface Polyline {
  id: number;
  name: string;
  description: string;
  closed: boolean;
  vertices: Vertex[];
  style: LineStyle | null;
  createdAt: string;
  updatedAt: string;
}

/** Запрос на создание/обновление линии. */
export interface PolylineRequest {
  name: string;
  description: string;
  closed: boolean;
  vertices: Vertex[];
  style: LineStyle | null;
}

/** Текстовая надпись (TEXT/MTEXT), импортированная из DXF. */
export interface Annotation {
  id: number;
  /** Текст надписи. */
  content: string;
  /** Геодезическая X (восток) — точка вставки. */
  x: number;
  /** Геодезическая Y (север) — точка вставки. */
  y: number;
  /** Геодезическая Z (высота). */
  z: number;
  /** Высота текста в единицах чертежа. */
  height: number | null;
  /** Угол поворота (градусы, против часовой стрелки). */
  rotation: number | null;
  /** Слой DXF. */
  layer: string | null;
  /** Цвет #RRGGBB. */
  color: string | null;
}

/** Растровая подложка (IMAGE), импортированная из DXF. */
export interface RasterImage {
  id: number;
  /** Название подложки (IMAGE-handle). */
  name: string;
  /** Путь к файлу изображения (из IMAGEDEF). */
  path: string | null;
  /** Слой DXF. */
  layer: string | null;
  /** Углы рамки подложки в геодезических координатах. */
  vertices: Vertex[];
}

/** Результат импорта DXF. */
export interface DxfImportResult {
  /** Сколько точек импортировано. */
  points: number;
  /** Сколько линий импортировано. */
  polylines: number;
  /** Сколько текстовых надписей импортировано. */
  texts: number;
  /** Сколько растровых подложек импортировано. */
  rasters: number;
  /** Предупреждения парсера. */
  warnings: string[];
}

/** Геодезические границы (bounding box) набора данных. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Плотность объектов (точек и линий) в одном тайле. */
export interface TileDensity {
  tileX: number;
  tileY: number;
  pointCount: number;
  polylineCount: number;
  totalCount: number;
  bounds: Bounds;
}

/** Обзорная информация для первой отрисовки карты (GET /api/overview). */
export interface Overview {
  /** Общие границы всех точек и линий; null, если данных нет. */
  bounds: Bounds | null;
  /** Самые плотные тайлы, отсортированные по убыванию totalCount. */
  topTiles: TileDensity[];
  totalPoints: number;
  totalPolylines: number;
  tileSize: number;
}

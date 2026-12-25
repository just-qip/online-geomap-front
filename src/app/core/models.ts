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

/** Линия (полилиния). */
export interface Polyline {
  id: number;
  name: string;
  description: string;
  closed: boolean;
  vertices: Vertex[];
  createdAt: string;
  updatedAt: string;
}

/** Запрос на создание/обновление линии. */
export interface PolylineRequest {
  name: string;
  description: string;
  closed: boolean;
  vertices: Vertex[];
}

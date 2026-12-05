/**
 * Shared map controller base (Google Maps JavaScript API).
 * `mapInstance` is a google.maps.Map once a subclass has initialised it.
 */
export interface MapCoordinates {
  latitude: number;
  longitude: number;
}
export abstract class BaseMapController {
  protected mapInstance: any = null;
  protected container: HTMLElement | null = null;
  protected isDestroyed = false;
  constructor(protected options: { zoom?: number; minZoom?: number; maxZoom?: number } = {}) {}

  public abstract initialize(container: HTMLElement, initialCoords: MapCoordinates): Promise<void>;

  public panTo(coords: MapCoordinates, _duration = 0.4): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.panTo({ lat: coords.latitude, lng: coords.longitude });
  }

  public setView(coords: MapCoordinates, zoom?: number): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.panTo({ lat: coords.latitude, lng: coords.longitude });
    this.mapInstance.setZoom(zoom ?? this.options.zoom ?? 15);
  }

  public zoomIn(): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.setZoom((this.mapInstance.getZoom() ?? 15) + 1);
  }

  public zoomOut(): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.setZoom((this.mapInstance.getZoom() ?? 15) - 1);
  }

  /** Google maps have no remove(); subclasses detach their own layers, then the DOM is cleared. */
  public destroy(): void {
    this.isDestroyed = true;
    if (this.mapInstance && typeof this.mapInstance.remove === "function") this.mapInstance.remove();
    if (this.container && this.mapInstance && typeof (window as any).google !== "undefined") {
      (window as any).google.maps.event?.clearInstanceListeners?.(this.mapInstance);
    }
    this.mapInstance = null;
    this.container = null;
  }
}

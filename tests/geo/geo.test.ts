import { describe, expect, it } from "vitest";
import { haversineDistanceKm, isWithinRadiusKm } from "../../src/geo/distance.js";
import { getDefaultGeoResolver } from "../../src/geo/resolver.js";

describe("Geolocalización España y cálculo por radio", () => {
  const resolver = getDefaultGeoResolver();

  it("resuelve un municipio por código postal exacto y devuelve coordenadas", () => {
    const loc = resolver.resolve({ postalCode: "28901" });
    expect(loc).toBeDefined();
    expect(loc?.municipality).toBe("Getafe");
    expect(loc?.province).toBe("Madrid");
    expect(loc?.provinceCode).toBe("28");
    expect(loc?.coordinates).toBeDefined();
  });

  it("resuelve un municipio a partir de texto libre con alias y sin tildes", () => {
    const loc = resolver.resolve({ rawText: "Tienda centro comercial - Donostia, España" });
    expect(loc?.municipality).toBe("Donostia-San Sebastián");
    expect(loc?.province).toBe("Gipuzkoa");
    expect(loc?.autonomousCommunity).toBe("País Vasco");
  });

  it("hace fallback por los 2 primeros dígitos del código postal cuando el CP específico no está listado", () => {
    const loc = resolver.resolve({ postalCode: "46015" });
    expect(loc?.province).toBe("Valencia");
    expect(loc?.provinceCode).toBe("46");
    expect(loc?.postalCode).toBe("46015");
    expect(loc?.coordinates).toBeDefined();
  });

  it("calcula distancias Haversine coherentes y filtra correctamente por radio en km", () => {
    const madrid = resolver.resolve({ municipality: "Madrid" })!.coordinates!;
    const getafe = resolver.resolve({ municipality: "Getafe" })!.coordinates!;
    const barcelona = resolver.resolve({ municipality: "Barcelona" })!.coordinates!;

    const distMadridGetafe = haversineDistanceKm(madrid, getafe);
    const distMadridBcn = haversineDistanceKm(madrid, barcelona);

    expect(distMadridGetafe).toBeGreaterThan(10);
    expect(distMadridGetafe).toBeLessThan(18);
    expect(distMadridBcn).toBeGreaterThan(480);
    expect(distMadridBcn).toBeLessThan(530);

    expect(isWithinRadiusKm(madrid, getafe, 20)).toBe(true);
    expect(isWithinRadiusKm(madrid, barcelona, 50)).toBe(false);
  });

  it("sanea códigos postales de 4 dígitos o malformados de ATS externos sin romper la validación", () => {
    const bcn4Digits = resolver.resolve({ municipality: "Barcelona", postalCode: "8018" });
    expect(bcn4Digits?.postalCode).toBe("08018");
    expect(bcn4Digits?.province).toBe("Barcelona");

    const dirtyCp = resolver.resolve({ municipality: "Madrid", postalCode: "N/A" });
    expect(dirtyCp?.postalCode).toMatch(/^\d{5}$/);
    expect(dirtyCp?.province).toBe("Madrid");
  });
});

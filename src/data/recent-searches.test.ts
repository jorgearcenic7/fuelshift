import {describe,expect,it} from "vitest";
import {addRecent,parseRecent} from "./recent-searches";
describe("búsquedas recientes",()=>{
it("conserva seis textos únicos y descarta entradas no válidas",()=>{
expect(parseRecent('{"lat":42}')).toEqual([]);
expect(parseRecent('["Madrid",42,null,"Madrid"]')).toEqual(["Madrid"]);
expect(addRecent(["Alicante","Madrid","Bilbao","Cuenca","Granada","Huelva"]," Madrid ")).toEqual(["Madrid","Alicante","Bilbao","Cuenca","Granada","Huelva"]);
expect(addRecent(["Alicante","Madrid","Bilbao","Cuenca","Granada","Huelva"],"León")).toHaveLength(6);
  });
  it("no guarda coordenadas escritas a mano", () => {
    expect(addRecent(["Madrid"], "40.4168, -3.7038")).toEqual(["Madrid"]);
    expect(addRecent([], "40,4168 -3,7038")).toEqual([]);
    expect(addRecent([], "Calle Mayor 12, 28013")).toHaveLength(1);
});
});

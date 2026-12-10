import { it, expect } from 'vitest';
import { limpiarDireccion } from '../src/geo';
it('limpia', () => {
  expect(limpiarDireccion("AV. Bernardo O'higgins 1234 Depto. 56A")).toBe("Avenida Bernardo O'higgins 1234");
  expect(limpiarDireccion('Las Albacoras 12345, casa 12')).toBe('Las Albacoras 12345');
  expect(limpiarDireccion('Av. Gladys Marin 123, Torre A, Depto. 45')).toBe('Avenida Gladys Marin 123');
  expect(limpiarDireccion('Camino Loyola 123, Block 4')).toBe('Camino Loyola 123');
});

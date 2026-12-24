export interface Team {
  id: string;
  name: string;
  main: number;
  second: number;
  accent: number;
  logo: number;
  livery: 1 | 2 | 3;
}
/** invented teams: colours only, no real brands */
export const TEAMS: Team[] = [
  { id: 'aurora', name: 'Aurora', main: 0x0b2a6b, second: 0x050b1f, accent: 0xff6a13, logo: 0xf4f6fa, livery: 1 },
  { id: 'scarlet', name: 'Scarlatti', main: 0xc20812, second: 0x16090a, accent: 0xffd23a, logo: 0xffffff, livery: 2 },
  { id: 'mirage', name: 'Mirage', main: 0xc9ced4, second: 0x101317, accent: 0x00c4b0, logo: 0x0c1013, livery: 1 },
  { id: 'papaya', name: 'Kestrel', main: 0xf26a00, second: 0x14161a, accent: 0x33b6ff, logo: 0x121212, livery: 2 },
  { id: 'verdant', name: 'Verdant', main: 0x044a37, second: 0x02201a, accent: 0xc8f03c, logo: 0xf2f5ee, livery: 3 },
  { id: 'nimbus', name: 'Nimbus', main: 0x2b8fe0, second: 0x0a1f45, accent: 0xff4fa0, logo: 0xffffff, livery: 1 },
  { id: 'volt', name: 'Voltari', main: 0x15171b, second: 0x2c3036, accent: 0xb7f500, logo: 0xe9ecef, livery: 3 },
  { id: 'polar', name: 'Polar', main: 0xf0f2f4, second: 0x1c3f8f, accent: 0xe01f2d, logo: 0x15295c, livery: 2 },
  { id: 'orchid', name: 'Orchid', main: 0x4a1a86, second: 0x170a33, accent: 0xf7c0ff, logo: 0xffffff, livery: 2 },
  { id: 'solar', name: 'Solara', main: 0xf2b600, second: 0x1a1a1c, accent: 0xe8390e, logo: 0x141414, livery: 3 },
];

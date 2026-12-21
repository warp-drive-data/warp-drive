import type { Seed } from '@warp-drive/holodeck/program';

const seed: Seed = [
  {
    type: 'user',
    id: '1',
    attributes: { firstName: 'Chris', lastName: 'Thoburn' },
    relationships: {
      pets: {
        links: { self: '/api/user/1/relationships/pets', related: '/api/user/1/pets' },
        data: [{ type: 'pet', id: '1' }],
      },
    },
  },
  {
    type: 'user',
    id: '2',
    attributes: { firstName: 'Tom', lastName: 'Dale' },
    relationships: {
      pets: {
        links: { self: '/api/user/2/relationships/pets', related: '/api/user/2/pets' },
        data: [{ type: 'pet', id: '2' }],
      },
    },
  },
  {
    type: 'pet',
    id: '1',
    attributes: { name: 'Rey' },
    relationships: {
      owner: {
        links: { self: '/api/pet/1/relationships/owner', related: '/api/pet/1/owner' },
        data: { type: 'user', id: '1' },
      },
    },
  },
  {
    type: 'pet',
    id: '2',
    attributes: { name: 'Pixel' },
    relationships: {
      owner: {
        links: { self: '/api/pet/2/relationships/owner', related: '/api/pet/2/owner' },
        data: { type: 'user', id: '2' },
      },
    },
  },
];

export default seed;

import { UsersRepository } from './users.repository';

describe('UsersRepository.create', () => {
  const create = jest.fn();
  const repo = new UsersRepository({ user: { create } } as any);

  it('creates the customer profile together with a customer', async () => {
    await repo.create({ phone: '+910000000000', role: 'CUSTOMER' });
    expect(create).toHaveBeenLastCalledWith({
      data: { phone: '+910000000000', role: 'CUSTOMER', customer: { create: {} } },
    });
  });

  it('does not create one for a driver', async () => {
    await repo.create({ phone: '+910000000001', role: 'DRIVER' });
    expect(create).toHaveBeenLastCalledWith({ data: { phone: '+910000000001', role: 'DRIVER' } });
  });
});

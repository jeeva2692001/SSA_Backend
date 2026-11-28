import { getDataSource } from '../../../shared/config/data-source';
import { UserModel } from '../models/user.model';
import { Repository } from 'typeorm';

export class UserRepository {
  private async getRepository(): Promise<Repository<UserModel>> {
    const dataSource = await getDataSource();
    return dataSource.getRepository(UserModel);
  }

  async findById(id: number): Promise<UserModel | null> {
    const repo = await this.getRepository();
    return await repo.findOne({ where: { id } });
  }

  async findByUserId(userId: string): Promise<UserModel | null> {
    if (!userId) return null;
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('user')
      .where('TRIM(LOWER(user.userId)) = :userId', { userId: userId.trim().toLowerCase() })
      .getOne();
  }

  async findByEmail(email: string): Promise<UserModel | null> {
    if (!email) return null;
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('user')
      .where('TRIM(LOWER(user.email)) = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  async findByName(name: string): Promise<UserModel | null> {
    if (!name) return null;
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('user')
      .where('TRIM(LOWER(user.name)) = :name', { name: name.trim().toLowerCase() })
      .getOne();
  }

  async findAllByName(name: string): Promise<UserModel[]> {
    if (!name) return [];
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('user')
      .where('TRIM(LOWER(user.name)) = :name', { name: name.trim().toLowerCase() })
      .getMany();
  }

  async deleteById(id: number): Promise<boolean> {
    const repo = await this.getRepository();
    const result = await repo.delete({ id });
    return (result.affected ?? 0) > 0;
  }

  async createUser(userData: Partial<UserModel>): Promise<UserModel> {
    const repo = await this.getRepository();
    const user = repo.create(userData);
    return await repo.save(user);
  }

  async saveUser(user: UserModel): Promise<UserModel> {
    const repo = await this.getRepository();
    return await repo.save(user);
  }

  async countUsers(): Promise<number> {
    const repo = await this.getRepository();
    return await repo.count();
  }
}

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { UserRepository } from '../repositories/user.repository';
import { UserModel } from '../models/user.model';
import { CompanyRepository } from '../../company/repositories/company.repository';
import { CompanyModel } from '../../company/models/company.model';
import { BranchModel } from '../../branch/models/branch.model';
import { EmployeeModel } from '../../employee/models/employee.model';
import { getDataSource } from '../../../shared/config/data-source';

import { RbacService } from '../../rbac/services/rbac.service';

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-jwt-key-for-architect-erp';
const JWT_EXPIRY = process.env.JWT_EXPIRY || '1d';

export interface ProfileVerificationChallenge {
  verificationRequired: true;
  requiresEmailVerification: boolean;
  requiresPhoneVerification: boolean;
  maskedEmail: string | null;
  maskedPhone: string | null;
  emailSimulated: boolean;
  phoneSimulated: boolean;
}

export class ProfileVerificationRequiredError extends Error {
  public readonly challenge: ProfileVerificationChallenge;

  constructor(message: string, challenge: ProfileVerificationChallenge) {
    super(message);
    this.name = 'ProfileVerificationRequiredError';
    this.challenge = challenge;
  }
}

export class AuthService {
  private userRepository: UserRepository;
  private companyRepository: CompanyRepository;
  private rbacService: RbacService;

  constructor() {
    this.userRepository = new UserRepository();
    this.companyRepository = new CompanyRepository();
    this.rbacService = new RbacService();
  }

  async companyLogin(username: string, password: string): Promise<{ user: any; token: string; mustChangePassword?: boolean; maskedEmail?: string; username?: string; name?: string; role?: string }> {
    const trimmedUser = (username || '').trim();
    const trimmedPass = (password || '').trim();

    let company = await this.companyRepository.findByContactPerson(trimmedUser);
    if (!company) {
      company = await this.companyRepository.findByCompanyId(trimmedUser);
    }
    if (!company) {
      company = await this.companyRepository.findByEmail(trimmedUser);
    }

    if (!company) {
      throw new Error('Invalid Username or Password.');
    }

    if (company.status === 'Inactive') {
      throw new Error('This account has been deactivated. Please contact your administrator.');
    }

    if (!company.password) {
      throw new Error('Company account has no password set. Please contact your administrator.');
    }

    const isPasswordValid = await bcrypt.compare(trimmedPass, company.password);
    if (!isPasswordValid) {
      throw new Error('Invalid Username or Password.');
    }

    // Temporarily bypass first-time login OTP verification to prevent interruption
    const mustChange = false; // !!company.isFirstLogin;
    if (mustChange) {
      const { otpService } = await import('./otp.service');
      const otpResult = await otpService.createAndSendOtp(
        company.contactPerson,
        company.email,
        company.contactPerson,
        'initial_login',
        company.name
      );
      return {
        mustChangePassword: true,
        maskedEmail: otpResult.maskedEmail,
        username: company.contactPerson,
        name: company.name,
        role: 'Company',
        user: {
          id: company.companyId,
          userId: company.companyId,
          name: company.name,
          email: company.email,
          role: 'Company',
          contactPerson: company.contactPerson,
          status: company.status,
          mustChangePassword: true,
        },
        token: null as any,
      };
    }

    const token = jwt.sign(
      {
        id: company.id,
        companyId: company.companyId,
        email: company.email,
        role: 'Company',
        name: company.name,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY as any }
    );

    const permissions = await this.rbacService.getUserPermissions('Company');

    const companyResponse = {
      id: company.companyId,
      userId: company.companyId,
      companyId: company.companyId,
      name: company.name,
      email: company.email,
      role: 'Company',
      contactPerson: company.contactPerson,
      status: company.status,
      mustChangePassword: false,
      permissions,
    };

    return { user: companyResponse, token };
  }

  async login(username: string, password: string): Promise<{ user: any; token: string; mustChangePassword?: boolean; maskedEmail?: string; username?: string; name?: string; role?: string }> {
    const trimmedUser = (username || '').trim();
    const trimmedPass = (password || '').trim();

    // 1. Try to find in UserRepository (by userId, email, or name - supporting disambiguation if names collide across companies)
    const candidateUsers: UserModel[] = [];
    const seenUserIds = new Set<number>();
    const addCandidate = (u: UserModel | null | undefined) => {
      if (u && !seenUserIds.has(u.id)) {
        seenUserIds.add(u.id);
        candidateUsers.push(u);
      }
    };

    addCandidate(await this.userRepository.findByUserId(trimmedUser));
    addCandidate(await this.userRepository.findByEmail(trimmedUser));
    const usersByName = await this.userRepository.findAllByName(trimmedUser);
    for (const u of usersByName) {
      addCandidate(u);
    }

    let user: UserModel | null = null;
    for (const candidate of candidateUsers) {
      if (await bcrypt.compare(trimmedPass, candidate.password)) {
        user = candidate;
        break;
      }
    }

    if (user) {

      // Temporarily bypass first-time login OTP verification to prevent interruption
      const mustChange = false; // user.role !== 'Super Admin' && !!user.isFirstLogin;
      if (mustChange) {
        const { otpService } = await import('./otp.service');
        const otpResult = await otpService.createAndSendOtp(
          user.userId,
          user.email || 'user@ssa-erp.com',
          user.name || user.userId
        );
        return {
          mustChangePassword: true,
          maskedEmail: otpResult.maskedEmail,
          username: user.userId,
          name: user.name,
          role: user.role,
          user: {
            id: `USR-${String(user.id).padStart(3, '0')}`,
            userId: user.userId,
            name: user.name,
            email: user.email,
            role: user.role,
            avatar: user.avatar,
            mustChangePassword: true,
          },
          token: null as any,
        };
      }

      // Check if this user is linked to an Employee record
      let employee = null;
      try {
        const dataSource = await getDataSource();
        const empRepo = dataSource.getRepository(EmployeeModel);
        if (user.email) {
          employee = await empRepo.findOne({ where: { email: user.email } });
        }
        if (!employee && user.name) {
          employee = await empRepo.createQueryBuilder('employee')
            .where('LOWER(employee.name) = :name', { name: user.name.trim().toLowerCase() })
            .getOne();
        }
      } catch (empErr) {
        console.warn('Could not query employee for user login:', empErr);
      }

      const token = jwt.sign(
        {
          id: user.id,
          userId: user.userId,
          email: user.email,
          role: user.role,
          companyId: employee?.companyId,
          employeeId: employee?.employeeId,
          branchId: employee?.branchId,
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );

      const permissions = await this.rbacService.getUserPermissions(user.role, employee?.companyId);

      const userResponse = {
        id: `USR-${String(user.id).padStart(3, '0')}`,
        userId: user.userId,
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        mobileNumber: user.phone || '',
        role: user.role,
        avatar: user.avatar,
        companyId: employee?.companyId,
        employeeId: employee?.employeeId,
        branchId: employee?.branchId,
        mustChangePassword: false,
        permissions,
      };

      return { user: userResponse, token };
    }

    // 2. Try to find in CompanyRepository (by contactPerson, companyId, or email)
    let company = await this.companyRepository.findByContactPerson(trimmedUser);
    if (!company) {
      company = await this.companyRepository.findByCompanyId(trimmedUser);
    }
    if (!company) {
      company = await this.companyRepository.findByEmail(trimmedUser);
    }

    if (company) {
      if (company.status === 'Inactive') {
        throw new Error('This account has been deactivated. Please contact your administrator.');
      }

      if (!company.password) {
        throw new Error('Company account has no password set. Please contact your administrator.');
      }

      const isPasswordValid = await bcrypt.compare(trimmedPass, company.password);
      if (!isPasswordValid) {
        throw new Error('Invalid Username or Password.');
      }

      // Temporarily bypass first-time login OTP verification to prevent interruption
      const mustChange = false; // !!company.isFirstLogin;
      if (mustChange) {
        const { otpService } = await import('./otp.service');
        const otpResult = await otpService.createAndSendOtp(
          company.contactPerson,
          company.email,
          company.contactPerson,
          'initial_login',
          company.name
        );
        return {
          mustChangePassword: true,
          maskedEmail: otpResult.maskedEmail,
          username: company.contactPerson,
          name: company.name,
          role: 'Company',
          user: {
            id: company.companyId,
            userId: company.companyId,
            name: company.name,
            email: company.email,
            role: 'Company',
            contactPerson: company.contactPerson,
            status: company.status,
            mustChangePassword: true,
          },
          token: null as any,
        };
      }

      const token = jwt.sign(
        {
          id: company.id,
          companyId: company.companyId,
          email: company.email,
          role: 'Company',
          name: company.name,
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );

      const permissions = await this.rbacService.getUserPermissions('Company');

      const companyResponse = {
        id: company.companyId,
        userId: company.companyId,
        name: company.name,
        email: company.email,
        role: 'Company',
        contactPerson: company.contactPerson,
        status: company.status,
        mustChangePassword: false,
        permissions,
      };

      return { user: companyResponse, token };
    }

    // 3. Try to find in BranchRepository (by branchId or code)
    const dataSource = await getDataSource();
    const branchRepo = dataSource.getRepository(BranchModel);
    let branch = await branchRepo.createQueryBuilder('branch')
      .where('LOWER(branch.branchId) = :u OR LOWER(branch.code) = :u', { u: trimmedUser.toLowerCase() })
      .getOne();

    if (branch) {
      if (branch.status === 'Inactive') {
        throw new Error('This branch has been deactivated. Please contact your administrator.');
      }

      const savedPassword = branch.password || await bcrypt.hash('Branch@123', 10);
      const isPasswordValid = await bcrypt.compare(trimmedPass, savedPassword);
      if (!isPasswordValid) {
        throw new Error('Invalid Username or Password.');
      }

      // Temporarily bypass first-time login OTP verification to prevent interruption
      const mustChange = false; // !!branch.isFirstLogin;
      if (mustChange) {
        const { otpService } = await import('./otp.service');
        const otpResult = await otpService.createAndSendOtp(
          branch.branchId,
          `${branch.code.toLowerCase()}@ssa-erp.com`,
          branch.name || branch.branchId
        );
        return {
          mustChangePassword: true,
          maskedEmail: otpResult.maskedEmail,
          username: branch.branchId,
          name: branch.name,
          role: 'Branch',
          user: {
            id: branch.branchId,
            userId: branch.branchId,
            name: branch.name,
            role: 'Branch',
            code: branch.code,
            manager: branch.manager,
            companyId: branch.companyId,
            mustChangePassword: true,
          },
          token: null as any,
        };
      }

      const token = jwt.sign(
        {
          id: branch.id,
          branchId: branch.branchId,
          role: 'Branch',
          name: branch.name,
          companyId: branch.companyId,
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );

      const permissions = await this.rbacService.getUserPermissions('Branch');

      const branchResponse = {
        id: branch.branchId,
        userId: branch.branchId,
        name: branch.name,
        role: 'Branch',
        code: branch.code,
        manager: branch.manager,
        companyId: branch.companyId,
        mustChangePassword: false,
        permissions,
      };

      return { user: branchResponse, token };
    }

    throw new Error('Invalid Username or Password.');
  }

  async completeFirstLogin(
    username: string,
    otp: string,
    newPassword: string
  ): Promise<{ user: any; token: string }> {
    const trimmedUser = (username || '').trim();
    const trimmedOtp = (otp || '').trim();
    const trimmedNew = (newPassword || '').trim();

    if (!trimmedUser || !trimmedOtp || !trimmedNew) {
      throw new Error('Username, OTP, and new password are required.');
    }

    // Resolve target account first
    let user = await this.userRepository.findByUserId(trimmedUser);
    if (!user) {
      user = await this.userRepository.findByEmail(trimmedUser);
    }

    let company: CompanyModel | null = null;
    if (!user) {
      company = await this.companyRepository.findByContactPerson(trimmedUser);
      if (!company) {
        company = await this.companyRepository.findByCompanyId(trimmedUser);
      }
      if (!company) {
        company = await this.companyRepository.findByEmail(trimmedUser);
      }
    }

    let branch: BranchModel | null = null;
    if (!user && !company) {
      const dataSource = await getDataSource();
      const branchRepo = dataSource.getRepository(BranchModel);
      branch = await branchRepo.createQueryBuilder('branch')
        .where('LOWER(branch.branchId) = :u OR LOWER(branch.code) = :u', { u: trimmedUser.toLowerCase() })
        .getOne();
    }

    if (!user && !company && !branch) {
      throw new Error('Account not found.');
    }

    // 1. Verify OTP with email alias support
    const { otpService } = await import('./otp.service');
    const aliasEmail = user?.email || company?.email || (branch ? `${branch.code.toLowerCase()}@ssa-erp.com` : undefined);
    const otpResult = otpService.verifyOtp(trimmedUser, trimmedOtp, aliasEmail);
    if (!otpResult.valid) {
      throw new Error(otpResult.message || 'Invalid or expired OTP.');
    }

    // 2. Validate Password Policy
    if (trimmedNew.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    if (trimmedNew.length > 20) {
      throw new Error('Password cannot exceed 20 characters.');
    }
    if (!/[A-Z]/.test(trimmedNew)) {
      throw new Error('Password must contain at least one uppercase letter.');
    }
    if (!/[a-z]/.test(trimmedNew)) {
      throw new Error('Password must contain at least one lowercase letter.');
    }
    if (!/[0-9]/.test(trimmedNew)) {
      throw new Error('Password must contain at least one number.');
    }
    if (!/[^A-Za-z0-9]/.test(trimmedNew)) {
      throw new Error('Password must contain at least one special character (!@#$...).');
    }

    // 3. Prevent reusing the temporary password
    const currentPassHash = user?.password || company?.password || branch?.password;
    if (currentPassHash) {
      const isSame = await bcrypt.compare(trimmedNew, currentPassHash);
      if (isSame) {
        throw new Error('New password must be different from the temporary password.');
      }
    }

    const hashedNew = await bcrypt.hash(trimmedNew, 10);

    // 4. Update account and clear isFirstLogin
    if (user) {
      user.password = hashedNew;
      user.isFirstLogin = false;
      await this.userRepository.createUser(user);
      otpService.consumeOtp(trimmedUser);
      if (user.userId) otpService.consumeOtp(user.userId);
      if (user.email) otpService.consumeOtp(user.email);

      const token = jwt.sign(
        { id: user.id, userId: user.userId, email: user.email, role: user.role },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: `USR-${String(user.id).padStart(3, '0')}`,
          userId: user.userId,
          name: user.name,
          email: user.email,
          role: user.role,
          avatar: user.avatar,
          mustChangePassword: false,
        },
        token,
      };
    }

    if (company) {
      company.password = hashedNew;
      company.isFirstLogin = false;
      await this.companyRepository.createCompany(company);
      otpService.consumeOtp(trimmedUser);
      if (company.contactPerson) otpService.consumeOtp(company.contactPerson);
      if (company.companyId) otpService.consumeOtp(company.companyId);
      if (company.email) otpService.consumeOtp(company.email);

      const token = jwt.sign(
        { id: company.id, companyId: company.companyId, email: company.email, role: 'Company', name: company.name },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: company.companyId,
          userId: company.companyId,
          name: company.name,
          email: company.email,
          role: 'Company',
          contactPerson: company.contactPerson,
          status: company.status,
          mustChangePassword: false,
        },
        token,
      };
    }

    if (branch) {
      branch.password = hashedNew;
      branch.isFirstLogin = false;
      const dataSource = await getDataSource();
      const branchRepo = dataSource.getRepository(BranchModel);
      await branchRepo.save(branch);
      otpService.consumeOtp(trimmedUser);
      if (branch.branchId) otpService.consumeOtp(branch.branchId);

      const token = jwt.sign(
        { id: branch.id, branchId: branch.branchId, role: 'Branch', name: branch.name, companyId: branch.companyId },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: branch.branchId,
          userId: branch.branchId,
          name: branch.name,
          role: 'Branch',
          code: branch.code,
          manager: branch.manager,
          companyId: branch.companyId,
          mustChangePassword: false,
        },
        token,
      };
    }

    throw new Error('Account not found.');
  }

  async register(userData: Partial<UserModel>): Promise<UserModel> {
    if (!userData.userId || !userData.email || !userData.password || !userData.name) {
      throw new Error('Missing required user registration fields.');
    }

    const existingUserById = await this.userRepository.findByUserId(userData.userId);
    if (existingUserById) {
      throw new Error('User ID is already registered.');
    }

    const existingUserByEmail = await this.userRepository.findByEmail(userData.email);
    if (existingUserByEmail) {
      throw new Error('Email is already registered.');
    }

    const hashedPassword = await bcrypt.hash((userData.password || '').trim(), 10);
    const newUserData = {
      ...userData,
      password: hashedPassword,
      isFirstLogin: true,
    };

    return await this.userRepository.createUser(newUserData);
  }

  async changeInitialPassword(
    username: string,
    currentPassword: string,
    newPassword: string
  ): Promise<{ user: any; token: string }> {
    const trimmedUser = (username || '').trim();
    const trimmedCurrent = (currentPassword || '').trim();
    const trimmedNew = (newPassword || '').trim();

    if (!trimmedUser || !trimmedCurrent || !trimmedNew) {
      throw new Error('Username, current password, and new password are required.');
    }

    if (trimmedNew === trimmedCurrent) {
      throw new Error('New password must be different from the temporary password.');
    }

    if (trimmedNew.length < 8) {
      throw new Error('New password must be at least 8 characters.');
    }
    if (trimmedNew.length > 20) {
      throw new Error('New password cannot exceed 20 characters.');
    }
    if (!/[A-Z]/.test(trimmedNew)) {
      throw new Error('New password must contain at least one uppercase letter.');
    }
    if (!/[a-z]/.test(trimmedNew)) {
      throw new Error('New password must contain at least one lowercase letter.');
    }
    if (!/[0-9]/.test(trimmedNew)) {
      throw new Error('New password must contain at least one number.');
    }
    if (!/[^A-Za-z0-9]/.test(trimmedNew)) {
      throw new Error('New password must contain at least one special character (!@#$...).');
    }

    const hashedNew = await bcrypt.hash(trimmedNew, 10);

    // 1. Check User
    let user = await this.userRepository.findByUserId(trimmedUser);
    if (!user) {
      user = await this.userRepository.findByEmail(trimmedUser);
    }
    if (user) {
      const isValid = await bcrypt.compare(trimmedCurrent, user.password);
      if (!isValid) {
        throw new Error('Current temporary password is incorrect.');
      }
      user.password = hashedNew;
      user.isFirstLogin = false;
      await this.userRepository.createUser(user);

      const token = jwt.sign(
        { id: user.id, userId: user.userId, email: user.email, role: user.role },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: `USR-${String(user.id).padStart(3, '0')}`,
          userId: user.userId,
          name: user.name,
          email: user.email,
          role: user.role,
          avatar: user.avatar,
          mustChangePassword: false,
        },
        token,
      };
    }

    // 2. Check Company
    let company = await this.companyRepository.findByContactPerson(trimmedUser);
    if (!company) {
      company = await this.companyRepository.findByCompanyId(trimmedUser);
    }
    if (!company) {
      company = await this.companyRepository.findByEmail(trimmedUser);
    }
    if (company) {
      const currentHash = company.password || '';
      const isValid = await bcrypt.compare(trimmedCurrent, currentHash);
      if (!isValid) {
        throw new Error('Current temporary password is incorrect.');
      }
      company.password = hashedNew;
      company.isFirstLogin = false;
      await this.companyRepository.createCompany(company);

      const token = jwt.sign(
        { id: company.id, companyId: company.companyId, email: company.email, role: 'Company', name: company.name },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: company.companyId,
          userId: company.companyId,
          name: company.name,
          email: company.email,
          role: 'Company',
          contactPerson: company.contactPerson,
          status: company.status,
          mustChangePassword: false,
        },
        token,
      };
    }

    // 3. Check Branch
    const dataSource = await getDataSource();
    const branchRepo = dataSource.getRepository(BranchModel);
    let branch = await branchRepo.findOne({ where: { branchId: trimmedUser } });
    if (!branch) {
      branch = await branchRepo.findOne({ where: { code: trimmedUser } });
    }
    if (branch) {
      const savedPass = branch.password || (await bcrypt.hash('Branch@123', 10));
      const isValid = await bcrypt.compare(trimmedCurrent, savedPass);
      if (!isValid) {
        throw new Error('Current temporary password is incorrect.');
      }
      branch.password = hashedNew;
      branch.isFirstLogin = false;
      await branchRepo.save(branch);

      const token = jwt.sign(
        { id: branch.id, branchId: branch.branchId, role: 'Branch', name: branch.name, companyId: branch.companyId },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRY as any }
      );
      return {
        user: {
          id: branch.branchId,
          userId: branch.branchId,
          name: branch.name,
          role: 'Branch',
          code: branch.code,
          manager: branch.manager,
          companyId: branch.companyId,
          mustChangePassword: false,
        },
        token,
      };
    }

    throw new Error('Account not found.');
  }

  async verifyToken(token: string): Promise<any> {
    try {
      return jwt.verify(token, JWT_SECRET);
    } catch (err) {
      throw new Error('Invalid or expired authentication token.');
    }
  }

  async getUserById(id: number): Promise<UserModel | null> {
    return await this.userRepository.findById(id);
  }

  async getCompanyById(id: number | string): Promise<CompanyModel | null> {
    if (!id) return null;
    if (typeof id === 'string' && isNaN(Number(id))) {
      return await this.companyRepository.findByCompanyId(id);
    }
    const num = Number(id);
    if (!isNaN(num)) {
      const byNum = await this.companyRepository.findById(num);
      if (byNum) return byNum;
    }
    return await this.companyRepository.findByCompanyId(String(id));
  }

  async getBranchById(id: number | string): Promise<BranchModel | null> {
    if (!id) return null;
    const dataSource = await getDataSource();
    const branchRepo = dataSource.getRepository(BranchModel);
    if (typeof id === 'string' && isNaN(Number(id))) {
      return await branchRepo.findOne({ where: [{ branchId: id }, { code: id }] });
    }
    const num = Number(id);
    if (!isNaN(num)) {
      const byNum = await branchRepo.findOne({ where: { id: num } });
      if (byNum) return byNum;
    }
    return await branchRepo.findOne({ where: { branchId: String(id) } });
  }

  private async resolveProfileAccount(currentUser: any): Promise<
    | { kind: 'company'; company: CompanyModel; userKey: string; displayName: string; currentEmail: string; currentPhone: string }
    | { kind: 'branch'; branch: BranchModel; userKey: string; displayName: string; currentEmail: string; currentPhone: string }
    | { kind: 'user'; user: UserModel; userKey: string; displayName: string; currentEmail: string; currentPhone: string }
  > {
    if (currentUser.role === 'Company') {
      const companyId = currentUser.companyId || currentUser.id;
      let company = await this.companyRepository.findByCompanyId(companyId);
      if (!company && !isNaN(Number(companyId))) {
        company = await this.companyRepository.findById(Number(companyId));
      }
      if (!company) {
        throw new Error('Company account not found.');
      }
      return {
        kind: 'company',
        company,
        userKey: `company:${company.companyId}`,
        displayName: company.contactPerson || company.name || 'Company Admin',
        currentEmail: (company.email || '').trim().toLowerCase(),
        currentPhone: (company.phone || company.mobileNumber || '').trim(),
      };
    }

    if (currentUser.role === 'Branch') {
      const dataSource = await getDataSource();
      const branchRepo = dataSource.getRepository(BranchModel);
      const branchId = currentUser.branchId || currentUser.id;
      let branch = await branchRepo.findOne({ where: [{ branchId }, { code: branchId }] });
      if (!branch && !isNaN(Number(branchId))) {
        branch = await branchRepo.findOne({ where: { id: Number(branchId) } });
      }
      if (!branch) {
        throw new Error('Branch account not found.');
      }
      return {
        kind: 'branch',
        branch,
        userKey: `branch:${branch.branchId}`,
        displayName: branch.manager || branch.name || 'Branch Manager',
        currentEmail: '',
        currentPhone: (branch.phone || '').trim(),
      };
    }

    let user = await this.userRepository.findById(Number(currentUser.id));
    if (!user && currentUser.userId) {
      user = await this.userRepository.findByUserId(currentUser.userId);
    }
    if (!user && currentUser.email) {
      user = await this.userRepository.findByEmail(currentUser.email);
    }
    if (!user && (currentUser.companyId || currentUser.role === 'Admin')) {
      const targetCompId = currentUser.companyId || currentUser.id;
      let comp = await this.companyRepository.findByCompanyId(targetCompId);
      if (!comp && !isNaN(Number(targetCompId))) {
        comp = await this.companyRepository.findById(Number(targetCompId));
      }
      if (comp) {
        return {
          kind: 'company',
          company: comp,
          userKey: `company:${comp.companyId}`,
          displayName: comp.contactPerson || comp.name || 'Company Admin',
          currentEmail: (comp.email || '').trim().toLowerCase(),
          currentPhone: (comp.phone || comp.mobileNumber || '').trim(),
        };
      }
    }
    if (!user) {
      throw new Error('User not found.');
    }

    return {
      kind: 'user',
      user,
      userKey: `user:${user.id}`,
      displayName: user.name || user.userId || 'User',
      currentEmail: (user.email || '').trim().toLowerCase(),
      currentPhone: (user.phone || '').trim(),
    };
  }

  private async validateChangedContactDetails(
    account: Awaited<ReturnType<AuthService['resolveProfileAccount']>>,
    nextEmail: string,
    nextPhone: string,
    emailChanged: boolean,
    phoneChanged: boolean
  ): Promise<void> {
    if (emailChanged) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (account.kind === 'company') {
        const existing = await this.companyRepository.findByEmail(nextEmail);
        if (existing && existing.companyId !== account.company.companyId) {
          throw new Error('Email is already registered by another account.');
        }
      } else if (account.kind === 'user') {
        const existing = await this.userRepository.findByEmail(nextEmail);
        if (existing && existing.id !== account.user.id) {
          throw new Error('Email is already registered by another account.');
        }
      }
    }

    if (phoneChanged) {
      const digitsOnly = nextPhone.replace(/\D/g, '');
      if (digitsOnly.length < 7 || digitsOnly.length > 15) {
        throw new Error('Phone number must contain between 7 and 15 digits.');
      }
      if (/^(\d)\1+$/.test(digitsOnly)) {
        throw new Error('Please enter a valid mobile number.');
      }
    }
  }

  async requestProfileContactVerification(
    currentUser: any,
    profileData: { email?: string; phone?: string; mobileNumber?: string }
  ): Promise<ProfileVerificationChallenge & { message: string }> {
    const account = await this.resolveProfileAccount(currentUser);
    const nextEmail = profileData.email !== undefined ? profileData.email.trim().toLowerCase() : account.currentEmail;
    const rawNextPhone = profileData.mobileNumber !== undefined || profileData.phone !== undefined
      ? (profileData.mobileNumber ?? profileData.phone ?? '').trim()
      : account.currentPhone;

    if (account.kind !== 'branch' && profileData.email !== undefined && !nextEmail) {
      throw new Error('Email address is required.');
    }

    const emailChanged = account.kind !== 'branch' && !!nextEmail && nextEmail !== account.currentEmail;
    const phoneChanged = !!rawNextPhone && rawNextPhone !== account.currentPhone;

    await this.validateChangedContactDetails(account, nextEmail, rawNextPhone, emailChanged, phoneChanged);

    if (!emailChanged && !phoneChanged) {
      return {
        verificationRequired: true,
        requiresEmailVerification: false,
        requiresPhoneVerification: false,
        maskedEmail: null,
        maskedPhone: null,
        emailSimulated: false,
        phoneSimulated: false,
        message: 'No email or mobile number changes detected.',
      };
    }

    const { otpService } = await import('./otp.service');
    let maskedEmail: string | null = null;
    let maskedPhone: string | null = null;
    let emailSimulated = false;
    let phoneSimulated = false;

    if (emailChanged) {
      const res = await otpService.createContactVerificationOtp({
        userKey: account.userKey,
        channel: 'email',
        target: nextEmail,
        userName: account.displayName,
      });
      maskedEmail = res.maskedTarget;
      emailSimulated = res.simulated;
    }

    if (phoneChanged) {
      const res = await otpService.createContactVerificationOtp({
        userKey: account.userKey,
        channel: 'phone',
        target: rawNextPhone,
        userName: account.displayName,
      });
      maskedPhone = res.maskedTarget;
      phoneSimulated = res.simulated;
    }

    return {
      verificationRequired: true,
      requiresEmailVerification: emailChanged,
      requiresPhoneVerification: phoneChanged,
      maskedEmail,
      maskedPhone,
      emailSimulated,
      phoneSimulated,
      message: 'Verification OTP sent to your updated contact details.',
    };
  }

  async updateProfile(
    currentUser: any,
    profileData: {
      name?: string;
      email?: string;
      contactPerson?: string;
      phone?: string;
      mobileNumber?: string;
      emailOtp?: string;
      phoneOtp?: string;
    }
  ): Promise<any> {
    const { name, email, phone, mobileNumber, emailOtp, phoneOtp } = profileData;
    const account = await this.resolveProfileAccount(currentUser);

    const nextEmail = email !== undefined ? email.trim().toLowerCase() : account.currentEmail;
    const nextPhone = mobileNumber !== undefined || phone !== undefined
      ? (mobileNumber ?? phone ?? '').trim()
      : account.currentPhone;

    if (account.kind !== 'branch' && email !== undefined && !nextEmail) {
      throw new Error('Email address is required.');
    }

    const emailChanged = account.kind !== 'branch' && !!nextEmail && nextEmail !== account.currentEmail;
    const phoneChanged = !!nextPhone && nextPhone !== account.currentPhone;

    await this.validateChangedContactDetails(account, nextEmail, nextPhone, emailChanged, phoneChanged);

    if (emailChanged || phoneChanged) {
      const missingEmailOtp = emailChanged && !(emailOtp || '').trim();
      const missingPhoneOtp = phoneChanged && !(phoneOtp || '').trim();

      if (missingEmailOtp || missingPhoneOtp) {
        const challenge = await this.requestProfileContactVerification(currentUser, profileData);
        throw new ProfileVerificationRequiredError(
          'Please verify your updated email address or mobile number via OTP before saving.',
          challenge
        );
      }

      const { otpService } = await import('./otp.service');
      if (emailChanged) {
        const emailCheck = otpService.verifyContactOtp(account.userKey, 'email', nextEmail, emailOtp!);
        if (!emailCheck.valid) {
          throw new Error(emailCheck.message || 'Invalid email verification OTP.');
        }
      }
      if (phoneChanged) {
        const phoneCheck = otpService.verifyContactOtp(account.userKey, 'phone', nextPhone, phoneOtp!);
        if (!phoneCheck.valid) {
          throw new Error(phoneCheck.message || 'Invalid mobile verification OTP.');
        }
      }

      if (emailChanged) otpService.consumeContactOtp(account.userKey, 'email');
      if (phoneChanged) otpService.consumeContactOtp(account.userKey, 'phone');
    }

    if (account.kind === 'company') {
      const { company } = account;
      if (name && name.trim()) {
        company.contactPerson = name.trim();
      }
      if (profileData.contactPerson && profileData.contactPerson.trim()) {
        company.contactPerson = profileData.contactPerson.trim();
      }
      if (emailChanged) {
        company.email = nextEmail;
      }
      if (mobileNumber !== undefined || phone !== undefined) {
        company.mobileNumber = nextPhone;
        company.phone = nextPhone;
      }

      const updated = await this.companyRepository.createCompany(company);
      const permissions = await this.rbacService.getUserPermissions(currentUser.role || 'Company');

      return {
        id: updated.companyId,
        userId: updated.companyId,
        companyId: updated.companyId,
        name: updated.name,
        email: updated.email,
        role: currentUser.role || 'Company',
        contactPerson: updated.contactPerson,
        status: updated.status,
        currency: updated.currency || 'INR',
        website: updated.website || '',
        phone: updated.phone || updated.mobileNumber || '',
        mobileNumber: updated.mobileNumber || updated.phone || '',
        address: updated.address || '',
        city: updated.city || '',
        state: updated.state || '',
        country: updated.country || 'India',
        legalEntity: updated.legalEntity || 'Private Limited Company',
        gstNo: updated.gstNo || '',
        panNo: updated.panNo || '',
        mustChangePassword: false,
        permissions,
      };
    }

    if (account.kind === 'branch') {
      const dataSource = await getDataSource();
      const branchRepo = dataSource.getRepository(BranchModel);
      const { branch } = account;

      if (name && name.trim()) {
        branch.manager = name.trim();
      }
      if (mobileNumber !== undefined || phone !== undefined) {
        branch.phone = nextPhone;
      }
      const updated = await branchRepo.save(branch);
      const permissions = await this.rbacService.getUserPermissions('Branch');

      return {
        id: updated.branchId,
        userId: updated.branchId,
        name: updated.name,
        role: 'Branch',
        code: updated.code,
        manager: updated.manager,
        phone: updated.phone || '',
        mobileNumber: updated.phone || '',
        status: updated.status,
        companyId: updated.companyId,
        mustChangePassword: false,
        permissions,
      };
    }

    const { user } = account;
    if (name && name.trim()) {
      user.name = name.trim();
    }
    if (emailChanged) {
      user.email = nextEmail;
    }
    if (mobileNumber !== undefined || phone !== undefined) {
      user.phone = nextPhone;
    }

    const updated = await this.userRepository.createUser(user);

    // Also update Employee record if exists
    let updatedCompanyId: string | undefined = currentUser?.companyId;
    try {
      const { EmployeeModel } = await import('../../employee/models/employee.model');
      const dataSource = await getDataSource();
      const empRepo = dataSource.getRepository(EmployeeModel);
      const whereConditions: any[] = [];
      if (currentUser.employeeId && currentUser.companyId) {
        whereConditions.push({ employeeId: currentUser.employeeId, companyId: currentUser.companyId });
      }
      if (currentUser.email) {
        whereConditions.push({ email: currentUser.email });
      }
      const employee = whereConditions.length > 0
        ? await empRepo.findOne({ where: whereConditions })
        : null;
      if (employee) {
        updatedCompanyId = employee.companyId || updatedCompanyId;
        if (name && name.trim()) employee.name = name.trim();
        if (emailChanged) employee.email = nextEmail;
        if (phoneChanged) employee.phone = nextPhone;
        await empRepo.save(employee);
      }
    } catch {
      // Ignore if employee model not available or not linked
    }

    const permissions = await this.rbacService.getUserPermissions(updated.role, updatedCompanyId);

    return {
      id: `USR-${String(updated.id).padStart(3, '0')}`,
      userId: updated.userId,
      name: updated.name,
      email: updated.email,
      phone: updated.phone || '',
      mobileNumber: updated.phone || '',
      role: updated.role,
      avatar: updated.avatar,
      mustChangePassword: false,
      permissions,
    };
  }

  async branchLogin(username: string, password: string): Promise<{ user: any; token: string }> {
    const dataSource = await getDataSource();
    const branchRepo = dataSource.getRepository(BranchModel);

    // Find branch by branchId or code
    let branch = await branchRepo.findOne({ where: { branchId: username } });
    if (!branch) {
      branch = await branchRepo.findOne({ where: { code: username } });
    }

    if (!branch) {
      throw new Error('Invalid Username or Password.');
    }

    if (branch.status === 'Inactive') {
      throw new Error('This branch has been deactivated. Please contact your administrator.');
    }

    const savedPassword = branch.password || await bcrypt.hash('Branch@123', 10);
    const isPasswordValid = await bcrypt.compare(password, savedPassword);
    if (!isPasswordValid) {
      throw new Error('Invalid Username or Password.');
    }

    const token = jwt.sign(
      {
        id: branch.id,
        branchId: branch.branchId,
        role: 'Branch',
        name: branch.name,
        companyId: branch.companyId,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY as any }
    );

    const branchResponse = {
      id: branch.branchId,
      userId: branch.branchId,
      name: branch.name,
      role: 'Branch',
      code: branch.code,
      manager: branch.manager,
      companyId: branch.companyId,
    };

    return { user: branchResponse, token };
  }

  async verifyUserForReset(username: string): Promise<{ exists: boolean; name: string; maskedEmail: string }> {
    const trimmed = (username || '').trim();
    if (!trimmed) {
      throw new Error('Username or email is required.');
    }

    if (!/[a-zA-Z0-9]/.test(trimmed)) {
      throw new Error('Username must contain alphanumeric characters.');
    }

    let foundEmail = '';
    let foundName = '';

    // 1. Check superadmin / UserRepository
    const user = await this.userRepository.findByUserId(trimmed);
    if (user) {
      foundName = user.name || user.userId;
      foundEmail = user.email || 'admin@ssa-erp.com';
    } else {
      const userByEmail = await this.userRepository.findByEmail(trimmed);
      if (userByEmail) {
        foundName = userByEmail.name || userByEmail.userId;
        foundEmail = userByEmail.email;
      }
    }

    // 2. Check CompanyRepository
    if (!foundEmail) {
      const company = await this.companyRepository.findByContactPerson(trimmed);
      if (company) {
        foundName = company.name || company.contactPerson;
        foundEmail = company.email;
      } else {
        const companyByEmail = await this.companyRepository.findByEmail(trimmed);
        if (companyByEmail) {
          foundName = companyByEmail.name || companyByEmail.contactPerson;
          foundEmail = companyByEmail.email;
        }
      }
    }

    // 3. Check BranchRepository
    if (!foundEmail) {
      const dataSource = await getDataSource();
      const branchRepo = dataSource.getRepository(BranchModel);
      let branch = await branchRepo.findOne({ where: { branchId: trimmed } });
      if (!branch) {
        branch = await branchRepo.findOne({ where: { code: trimmed } });
      }
      if (branch) {
        foundName = branch.name || branch.branchId;
        foundEmail = `${branch.code.toLowerCase()}@ssa-erp.com`;
      }
    }

    // 4. Superadmin fallback
    if (!foundEmail && (trimmed.toLowerCase() === 'superadmin' || trimmed.toLowerCase() === 'superadmin@ssa.com')) {
      foundName = 'Super Admin';
      foundEmail = 'superadmin@ssa-erp.com';
    }

    if (!foundEmail) {
      throw new Error('No registered account found with this username or email.');
    }

    // Generate & send OTP
    const { otpService } = await import('./otp.service');
    const otpResult = await otpService.createAndSendOtp(trimmed, foundEmail, foundName, 'password_reset');

    return {
      exists: true,
      name: otpResult.userName,
      maskedEmail: otpResult.maskedEmail,
    };
  }

  async verifyOtp(username: string, otp: string): Promise<{ valid: boolean; message?: string }> {
    const trimmed = (username || '').trim();
    if (!trimmed || !otp) {
      throw new Error('Username and OTP are required.');
    }

    // Resolve alias email if available
    let aliasEmail: string | undefined = undefined;
    const user = await this.userRepository.findByUserId(trimmed).catch(() => null);
    if (user?.email) {
      aliasEmail = user.email;
    } else {
      const company = await this.companyRepository.findByContactPerson(trimmed).catch(() => null)
        || await this.companyRepository.findByCompanyId(trimmed).catch(() => null);
      if (company?.email) {
        aliasEmail = company.email;
      }
    }

    const { otpService } = await import('./otp.service');
    const result = otpService.verifyOtp(trimmed, otp, aliasEmail);
    if (!result.valid) {
      throw new Error(result.message || 'Invalid OTP code.');
    }
    return result;
  }

  async resetPassword(username: string, newPassword: string): Promise<boolean> {
    const trimmed = (username || '').trim();
    if (!trimmed || !newPassword) {
      throw new Error('Username and new password are required.');
    }

    const hashedPassword = await bcrypt.hash(newPassword.trim(), 10);

    const user = await this.userRepository.findByUserId(trimmed);
    if (user) {
      user.password = hashedPassword;
      user.isFirstLogin = false;
      await this.userRepository.createUser(user);
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    const userByEmail = await this.userRepository.findByEmail(trimmed);
    if (userByEmail) {
      userByEmail.password = hashedPassword;
      userByEmail.isFirstLogin = false;
      await this.userRepository.createUser(userByEmail);
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    const company = await this.companyRepository.findByContactPerson(trimmed);
    if (company) {
      company.password = hashedPassword;
      company.isFirstLogin = false;
      await this.companyRepository.createCompany(company);
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    const companyByEmail = await this.companyRepository.findByEmail(trimmed);
    if (companyByEmail) {
      companyByEmail.password = hashedPassword;
      companyByEmail.isFirstLogin = false;
      await this.companyRepository.createCompany(companyByEmail);
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    const dataSource = await getDataSource();
    const branchRepo = dataSource.getRepository(BranchModel);
    let branch = await branchRepo.findOne({ where: { branchId: trimmed } });
    if (!branch) {
      branch = await branchRepo.findOne({ where: { code: trimmed } });
    }
    if (branch) {
      branch.password = hashedPassword;
      branch.isFirstLogin = false;
      await branchRepo.save(branch);
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    if (trimmed.toLowerCase() === 'superadmin') {
      const { otpService } = await import('./otp.service');
      otpService.consumeOtp(trimmed);
      return true;
    }

    throw new Error('No registered account found with this username or email.');
  }
}

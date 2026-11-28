import { NextRequest, NextResponse } from 'next/server';
import { AuthService, ProfileVerificationRequiredError } from '../services/auth.service';
import { UserModel } from '../models/user.model';

export class AuthController {
  private authService: AuthService;

  constructor() {
    this.authService = new AuthService();
  }

  async companyLogin(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, password } = body;

      if (!username || !password) {
        return NextResponse.json(
          { message: 'Username and password are required.' },
          { status: 400 }
        );
      }

      const result = await this.authService.companyLogin(username, password);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.companyLogin:', error.message);
      return NextResponse.json(
        { message: error.message || 'Authentication failed.' },
        { status: 401 }
      );
    }
  }

  async branchLogin(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, password } = body;

      if (!username || !password) {
        return NextResponse.json(
          { message: 'Username and password are required.' },
          { status: 400 }
        );
      }

      const result = await this.authService.branchLogin(username, password);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.branchLogin:', error.message);
      return NextResponse.json(
        { message: error.message || 'Authentication failed.' },
        { status: 401 }
      );
    }
  }

  async login(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, userId, password } = body;
      const targetUser = username || userId;

      if (!targetUser || !password) {
        return NextResponse.json(
          { message: 'Username and password are required.' },
          { status: 400 }
        );
      }

      const result = await this.authService.login(targetUser, password);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.login:', error.message);
      return NextResponse.json(
        { message: error.message || 'Authentication failed.' },
        { status: 401 }
      );
    }
  }

  async register(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const user = await this.authService.register(body);
      
      const userResponse = {
        id: `USR-${String(user.id).padStart(3, '0')}`,
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        avatar: user.avatar,
      };

      return NextResponse.json(userResponse, { status: 201 });
    } catch (error: any) {
      console.error('Error in AuthController.register:', error.message);
      return NextResponse.json(
        { message: error.message || 'Registration failed.' },
        { status: 400 }
      );
    }
  }

  async getProfile(req: NextRequest, currentUser: any): Promise<NextResponse> {
    try {
      const { RbacService } = await import('../../rbac/services/rbac.service');
      const rbacService = new RbacService();
      const permissions = await rbacService.getUserPermissions(currentUser.role, currentUser.companyId);

      if (currentUser.role === 'Company') {
        const companyResponse = {
          id: currentUser.companyId,
          userId: currentUser.companyId,
          companyId: currentUser.companyId,
          name: currentUser.name,
          email: currentUser.email,
          role: 'Company',
          contactPerson: currentUser.contactPerson,
          status: currentUser.status,
          currency: currentUser.currency || 'INR',
          website: currentUser.website || '',
          phone: currentUser.phone || currentUser.mobileNumber || '',
          mobileNumber: currentUser.mobileNumber || currentUser.phone || '',
          address: currentUser.address || '',
          city: currentUser.city || '',
          state: currentUser.state || '',
          country: currentUser.country || 'India',
          legalEntity: currentUser.legalEntity || 'Private Limited Company',
          gstNo: currentUser.gstNo || '',
          panNo: currentUser.panNo || '',
          // [FEATURE PAUSED] Re-enable in future: mustChangePassword: !!currentUser.isFirstLogin,
          mustChangePassword: false,
          permissions,
        };
        return NextResponse.json(companyResponse, { status: 200 });
      }

      if (currentUser.role === 'Branch') {
        const branchResponse = {
          id: currentUser.branchId,
          userId: currentUser.branchId,
          name: currentUser.name,
          role: 'Branch',
          code: currentUser.code,
          manager: currentUser.manager,
          phone: currentUser.phone || '',
          mobileNumber: currentUser.phone || '',
          status: currentUser.status,
          companyId: currentUser.companyId,
          // [FEATURE PAUSED] Re-enable in future: mustChangePassword: !!currentUser.isFirstLogin,
          mustChangePassword: false,
          permissions,
        };
        return NextResponse.json(branchResponse, { status: 200 });
      }

      const userResponse = {
        id: `USR-${String(currentUser.id).padStart(3, '0')}`,
        userId: currentUser.userId,
        name: currentUser.name,
        email: currentUser.email,
        phone: currentUser.phone || '',
        mobileNumber: currentUser.phone || '',
        role: currentUser.role,
        avatar: currentUser.avatar,
        companyId: currentUser.companyId,
        employeeId: currentUser.employeeId,
        branchId: currentUser.branchId,
        // [FEATURE PAUSED] Re-enable in future: mustChangePassword: currentUser.role === 'Super Admin' ? false : (currentUser.isFirstLogin ?? false),
        mustChangePassword: false,
        permissions,
      };
      return NextResponse.json(userResponse, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.getProfile:', error.message);
      return NextResponse.json(
        { message: 'Failed to retrieve profile.' },
        { status: 500 }
      );
    }
  }

  async requestProfileVerification(req: NextRequest, currentUser: any): Promise<NextResponse> {
    try {
      const body = await req.json();
      const result = await this.authService.requestProfileContactVerification(currentUser, body);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.requestProfileVerification:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to initiate contact verification.' },
        { status: 400 }
      );
    }
  }

  async updateProfile(req: NextRequest, currentUser: any): Promise<NextResponse> {
    try {
      const body = await req.json();
      const updatedUser = await this.authService.updateProfile(currentUser, body);
      return NextResponse.json(updatedUser, { status: 200 });
    } catch (error: any) {
      if (error instanceof ProfileVerificationRequiredError) {
        return NextResponse.json(
          {
            message: error.message,
            ...error.challenge,
          },
          { status: 409 }
        );
      }
      console.error('Error in AuthController.updateProfile:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to update profile.' },
        { status: 400 }
      );
    }
  }

  async forgotPassword(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username } = body;
      const result = await this.authService.verifyUserForReset(username);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.forgotPassword:', error.message);
      return NextResponse.json(
        { message: error.message || 'Verification failed.' },
        { status: 400 }
      );
    }
  }

  async verifyOtp(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, otp } = body;
      const result = await this.authService.verifyOtp(username, otp);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.verifyOtp:', error.message);
      return NextResponse.json(
        { message: error.message || 'OTP verification failed.' },
        { status: 400 }
      );
    }
  }

  async resendOtp(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username } = body;
      const result = await this.authService.verifyUserForReset(username);
      return NextResponse.json({ message: 'OTP resent successfully.', ...result }, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.resendOtp:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to resend OTP.' },
        { status: 400 }
      );
    }
  }

  async resetPassword(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, newPassword } = body;
      await this.authService.resetPassword(username, newPassword);
      return NextResponse.json({ message: 'Password reset successfully.' }, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.resetPassword:', error.message);
      return NextResponse.json(
        { message: error.message || 'Password reset failed.' },
        { status: 400 }
      );
    }
  }

  async changeInitialPassword(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, currentPassword, newPassword } = body;
      const result = await this.authService.changeInitialPassword(username, currentPassword, newPassword);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.changeInitialPassword:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to update initial password.' },
        { status: 400 }
      );
    }
  }

  async completeFirstLogin(req: NextRequest): Promise<NextResponse> {
    try {
      const body = await req.json();
      const { username, otp, newPassword } = body;
      const result = await this.authService.completeFirstLogin(username, otp, newPassword);
      return NextResponse.json(result, { status: 200 });
    } catch (error: any) {
      console.error('Error in AuthController.completeFirstLogin:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to complete first login verification.' },
        { status: 400 }
      );
    }
  }
}

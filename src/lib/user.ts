import { User, UserType } from "@prisma/client";

export type AuthUserPayload = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  userType: UserType;
};

export const toAuthUserPayload = (user: User): AuthUserPayload => ({
  id: user.id,
  email: user.email,
  name: user.name,
  phone: user.phone,
  userType: user.userType,
});

export const omitPassword = <T extends { password: string }>(
  user: T
): Omit<T, "password"> => {
  const { password: _, ...rest } = user;
  return rest;
};

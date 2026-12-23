import { UserModel, type UserDoc } from "@/db/models/user";

export async function findUserByEmail(email: string): Promise<UserDoc | null> {
  return UserModel.findOne({ email: email.trim().toLowerCase() }).lean<UserDoc | null>();
}

export async function findUserById(userId: string): Promise<UserDoc | null> {
  return UserModel.findById(userId).lean<UserDoc | null>();
}

export async function createUser(data: {
  email: string;
  passwordHash: string;
}): Promise<UserDoc> {
  const doc = await UserModel.create({
    email: data.email.trim().toLowerCase(),
    passwordHash: data.passwordHash,
    createdAt: new Date(),
  });
  return doc.toObject();
}

export async function upsertUserByEmail(data: {
  email: string;
  passwordHash: string;
}): Promise<UserDoc> {
  const email = data.email.trim().toLowerCase();
  const doc = await UserModel.findOneAndUpdate(
    { email },
    { $setOnInsert: { email, passwordHash: data.passwordHash, createdAt: new Date() } },
    { upsert: true, returnDocument: "after" },
  ).lean<UserDoc>();
  return doc;
}

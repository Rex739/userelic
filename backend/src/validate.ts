import { Type } from "@sinclair/typebox";

export const AmountString = Type.String({ pattern: "^[1-9][0-9]{0,38}$" });
export const AddressString = Type.String({ pattern: "^[GC][A-Z2-7]{55}$" });

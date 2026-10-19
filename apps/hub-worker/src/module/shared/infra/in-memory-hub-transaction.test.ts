import { hubTransactionContract } from "./hub-transaction.contract";
import { InMemoryHubTransaction } from "./in-memory-hub-transaction";

hubTransactionContract("in-memory", () => new InMemoryHubTransaction());

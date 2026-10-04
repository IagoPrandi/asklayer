# Solana devnet payment benchmark (2026-10-03)

Measured on 2026-10-03 in America/Sao_Paulo (UTC-03:00). Run: 4acae41bc359413285abe773e7023bd1. All timestamps in the evidence table below are UTC. Program: [8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K](https://explorer.solana.com/address/8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K?cluster=devnet); the verified RPC reported Solana core 4.3.0.

Devnet test tokens only. These results do not represent mainnet performance, fiat value, or human response time. Telegram transport and expert answers are synthetic; the MCP stdio buyer, HTTP API, authenticated webhook, database, worker and on-chain payments are real.

Latency starts at the authenticated webhook's recorded receipt time and ends when the backend observes finalized settlement and commits payouts/answer release. It includes worker polling and database overhead. It is not the block production timestamp.

Completed: 10/10; attempted: 10; success rate among attempted cycles: 100.00%. Minimum of ten completed cycles: met.

Median latency: 6561.5 ms; worst latency: 7672 ms.

Completed-cycle network fees: 100000 lamports. Vault rent locked and subsequently returned: 14884400 lamports. Recipient token account rent: 0 lamports. Permanent escrow receipt rent: 20066000 lamports. Rent is separate from network fees and token fund/platform fee. Costs of failed/incomplete cycles require chain reconciliation and are not inferred to be zero.

| Round | Status | Receipt-to-finalized (ms) | Network fee (lamports) | Vault rent (lamports) | Recipient ATA rent (lamports) | Escrow receipt rent (lamports) | Deposit | Settlement |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | complete | 7462 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/4Qt5iCevLZHwsmeXZE2eT7Ptcc4B17Q2uu4g1B8JWyjebzaAdHRod8rDxVyJPoi3Kf2rQu5NoXeD2z5kLXBmTL6j?cluster=devnet) | [transaction](https://explorer.solana.com/tx/5AqWjF5jJXcPTzF3ZJHBUYtzCfbijicDL3bHr8DD4c1PbujabiqEzjjMWVcmFAA8ZPDDYqtpRdf8TYm1GWtMqjHa?cluster=devnet) |
| 2 | complete | 7672 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/3UFqx7Ge3o3GaNaZGBNDiUzGpTsxofXZdwDBniYUTosFq7hA2RW1YLqhQvrrpzL7g8rdpMTXobiEpHy3DEqA3rTR?cluster=devnet) | [transaction](https://explorer.solana.com/tx/5ptyNEqvdJqPPpw1X6XniAcCgYTe9ZAt7pYs5zfwq2FtUqmkXgpyY5nHYriobSNXc5qMyQSm11UNkTqmzF9idM1G?cluster=devnet) |
| 3 | complete | 6366 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/4F1D8Kng8KygMgVLECvFJGJ93G8f7V3hWbdvzRtScfkpy3ASXMP9oxq9j9FkXvicrvd815fDe8Te3t6ULTzrKyxx?cluster=devnet) | [transaction](https://explorer.solana.com/tx/VvuuHYTzZhPvZP2xNDdBtJrECuX9otKY9hFHdG6oj4HcfvzJKgtSW74QQE7R2GyDDepLipKfHa5PqdiekDhfqPP?cluster=devnet) |
| 4 | complete | 7184 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/3srozkfUURpiw13YMEzip49Yp4oma852D8cDsxxcmuLoPJoLdwXo2dqa8zR7gu3YfhhBsy5tZx534HWqad6rNjPr?cluster=devnet) | [transaction](https://explorer.solana.com/tx/2PoYr9AM47K99DHmcfAVkr6arZZaBEmDp7DkKUhsV5ftW1yypEkMXa2hU5WjfV8rWbrJA2uRZBjd8FASLm1MpC7G?cluster=devnet) |
| 5 | complete | 6571 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/3yZ6NQB9JyasAobNjHJDZkaaPpR16H6MCAhnaHmucviV5uUEPbM75PW1zBC1JTNFruMEbZp9tqMkN8VSAs29XTaQ?cluster=devnet) | [transaction](https://explorer.solana.com/tx/4uxhjPBNAXFv5YmqoU9avjymZoKfYF1VCUQG7offJ4UR2s2BBrohBTVe8ANq2utUQbSMFh1PbZfYX1nCqcwQFy5U?cluster=devnet) |
| 6 | complete | 6867 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/wKHZDTh7qH7yfDosU8LJNoEpjSmQMdU4md9hBbvrUfygVioBxrcd5Tk74JFnHY4CZdiUrJ7zLPCR9feBSTXotFY?cluster=devnet) | [transaction](https://explorer.solana.com/tx/4iX82YemhXdvY33fFmDHzQidkEryyg3bNiFKZRGETC19U7DbMannL4LK7evQGxE2AZ9UFEuDD6MEe7e9GbUQEoKV?cluster=devnet) |
| 7 | complete | 6141 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/4gwA45NByeuPPSYx596UetJG8DwjV4XoDuonWbdKfZ36hpkcGBZVn2XtWzKmR6knzFach8FhAqToMpdWvAu57sen?cluster=devnet) | [transaction](https://explorer.solana.com/tx/5gKg2GKP4tyS2n21AXRrUN7C7s48gHNDdR6jJyWchDvSV9ksVVGJsxWx4eXr5kEj5vn49LcqwzPq8EakrEvfGp4g?cluster=devnet) |
| 8 | complete | 6016 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/uNtRz3fne6JYUyJfw4ER48cA6FyQKEnZqC2HmmguJtPmSb9i6PerGTW1Lc3XeNnSHL36F1jpM6HQWzi3jMjX4dZ?cluster=devnet) | [transaction](https://explorer.solana.com/tx/omAGMicy1Chtbj1vtTq92pvwHMxiXm3aX27wdx8BmYVUAHYTSw4zJnKtn9ZWsGE27vHgLSzv1A7q1uzKEs6M6dx?cluster=devnet) |
| 9 | complete | 6344 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/3t24jhT4fiiW2tWWyQo5CbvCizVcxgrzoDFm4LtoCgvsCBfF8SFUjyBwHKyq9jcrZUDWLUVhUcAVytL5kmiJT61S?cluster=devnet) | [transaction](https://explorer.solana.com/tx/4fu4mEmRzW7iv8pHcUJShXoyH6iZ7wbqitWKSN9yAFboz3riM46fWpBEVQ2Qpt8rUEs3TEH6DTagpqgrjbcwVGpg?cluster=devnet) |
| 10 | complete | 6552 | 10000 | 1488440 | 0 | 2006600 | [transaction](https://explorer.solana.com/tx/2h6k4UQkQH9vrRDKctXAk7WD5QgWSaWW7RZrYuW41WuKcwShvcEmPBfbDejFygLUQbkUhqhu7AZyxjgBP9U6dTet?cluster=devnet) | [transaction](https://explorer.solana.com/tx/pGULjiAgL1Kmv9HJU7pbB3d8rsnYqvsLmnv4eoUoZma4xuCsZwmcdsg2YQmsdrdivvad91gkg9VHq21AKqBSV82?cluster=devnet) |

## Public identities and independent verification

| Role | Address |
| --- | --- |
| Buyer / deposit fee payer | [ER6yt8ZtiEQ6R3YLiag3SqdG55gz5AkTqc8M3SXjfTT4](https://explorer.solana.com/address/ER6yt8ZtiEQ6R3YLiag3SqdG55gz5AkTqc8M3SXjfTT4?cluster=devnet) |
| Authority / settlement fee payer | [6RJhQLrAoLcY5aUFbRnWkbDA1RWrA4FGb1LhoNyf3XiT](https://explorer.solana.com/address/6RJhQLrAoLcY5aUFbRnWkbDA1RWrA4FGb1LhoNyf3XiT?cluster=devnet) |
| Expert recipient | [HKw2zsYGR2u9RQb7xTup8b6X6BXFzmo57rXzmCFHsuo5](https://explorer.solana.com/address/HKw2zsYGR2u9RQb7xTup8b6X6BXFzmo57rXzmCFHsuo5?cluster=devnet) |
| Platform fee recipient | [2PhztEC3iVRpqg2HQw3vBEoxXWNuj3bVrjrMpvio4rDT](https://explorer.solana.com/address/2PhztEC3iVRpqg2HQw3vBEoxXWNuj3bVrjrMpvio4rDT?cluster=devnet) |
| Six-decimal test mint | [2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37](https://explorer.solana.com/address/2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37?cluster=devnet) |

Each round deposited 5.000000 test tokens as the fund and 0.500000 as the platform fee. Independent finalized reads confirmed 20 successful transactions, exactly one expected signer per deposit/settlement, instruction identity/account order from the IDL, ten settled escrow receipts and ten closed vaults. Each escrow history contains exactly its deposit and settlement. Aggregate token changes: buyer -55.000000, expert +50.000000, platform +5.000000. All selected payouts, fees, call/round identities and terminal receipt fields matched.

Measured SOL changes across these transactions: buyer -20,116,000 lamports, authority -50,000 lamports. Their combined net debit (20,166,000 lamports, or 0.020166 SOL) equals permanent receipt rent plus network fees. Each vault locked 1,488,440 lamports and returned it to the buyer on closure; the same funding was reused between rounds. The 14,884,400-lamport vault-rent total above counts ten creation/closure cycles, not an additional net debit or peak funding requirement. Recipient ATAs already existed; this run incurred zero recipient ATA creation rent.

Independent database reads confirmed ten settled rounds, ten payouts totaling 50,000,000 base units, ten released/consumed expert answers and ten sent synthetic receipt notices. The benchmark checked each answer was absent from structured and text MCP output before starting settlement, then retrieved it after finalized payout/release. No live Telegram message was sent, and the synthetic specialist does not establish human answer quality or demand.

## Escrows and observed timeline

Call: b32eb07a-61b6-4bc0-84f9-5f7c6ae8bb75. These are application-observed timestamps, not precise consensus timestamps.

| Round | Escrow | Webhook receipt (UTC) | Finalized/released observation (UTC) |
| --- | --- | --- | --- |
| 1 | [HeWrAJuywwtKrVKd3UgwgpqAxYbmJebhrJVjPswfWcAW](https://explorer.solana.com/address/HeWrAJuywwtKrVKd3UgwgpqAxYbmJebhrJVjPswfWcAW?cluster=devnet) | 2026-10-04T01:16:29.934Z | 2026-10-04T01:16:37.396Z |
| 2 | [EoBaaxGbe5KWwPKN9B9YgDni81ASffMPMPiT9PwpsSAp](https://explorer.solana.com/address/EoBaaxGbe5KWwPKN9B9YgDni81ASffMPMPiT9PwpsSAp?cluster=devnet) | 2026-10-04T01:16:43.496Z | 2026-10-04T01:16:51.168Z |
| 3 | [Lb4sEp4nksfGxrkbzTk4aEhWVZYdxEAaDVTZeyjqS9t](https://explorer.solana.com/address/Lb4sEp4nksfGxrkbzTk4aEhWVZYdxEAaDVTZeyjqS9t?cluster=devnet) | 2026-10-04T01:16:56.674Z | 2026-10-04T01:17:03.040Z |
| 4 | [Ghe4vhCSyB15AxPRT4GvMWcarBfzYKKoY9covVH4DMYr](https://explorer.solana.com/address/Ghe4vhCSyB15AxPRT4GvMWcarBfzYKKoY9covVH4DMYr?cluster=devnet) | 2026-10-04T01:17:10.147Z | 2026-10-04T01:17:17.331Z |
| 5 | [9sAEoXNyto3opsMYiMaGiT4tk7rQcV5swW9BkV6t2RGX](https://explorer.solana.com/address/9sAEoXNyto3opsMYiMaGiT4tk7rQcV5swW9BkV6t2RGX?cluster=devnet) | 2026-10-04T01:17:22.273Z | 2026-10-04T01:17:28.844Z |
| 6 | [7hMqLeGmhVRFcY1BERv9Q513TidMgAHKWg33WpvwccRk](https://explorer.solana.com/address/7hMqLeGmhVRFcY1BERv9Q513TidMgAHKWg33WpvwccRk?cluster=devnet) | 2026-10-04T01:17:33.881Z | 2026-10-04T01:17:40.748Z |
| 7 | [isyZ1AUWxHEnog3mhy2TSq18METUqLjTLfXB16EGtFs](https://explorer.solana.com/address/isyZ1AUWxHEnog3mhy2TSq18METUqLjTLfXB16EGtFs?cluster=devnet) | 2026-10-04T01:17:46.066Z | 2026-10-04T01:17:52.207Z |
| 8 | [25DRH9ayp5BggKFeojHtyuMYEJo2f8zDeMagNzgr4jhx](https://explorer.solana.com/address/25DRH9ayp5BggKFeojHtyuMYEJo2f8zDeMagNzgr4jhx?cluster=devnet) | 2026-10-04T01:17:58.080Z | 2026-10-04T01:18:04.096Z |
| 9 | [jF1vaUz1ma8St4LqPFCBtPTFMwxhiitWBoYtU8fhnPD](https://explorer.solana.com/address/jF1vaUz1ma8St4LqPFCBtPTFMwxhiitWBoYtU8fhnPD?cluster=devnet) | 2026-10-04T01:18:12.177Z | 2026-10-04T01:18:18.521Z |
| 10 | [7taiLrhsQEJNrZWuzWyXAEjkCJerDVWYiDszLwJHj1uj](https://explorer.solana.com/address/7taiLrhsQEJNrZWuzWyXAEjkCJerDVWYiDszLwJHj1uj?cluster=devnet) | 2026-10-04T01:18:24.022Z | 2026-10-04T01:18:30.574Z |

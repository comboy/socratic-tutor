# How LLMs work

A language model reads text as [tokens](term:token), turns each into a vector, and predicts the next token from all the ones before it. These pages follow that path: from text to tokens, from the last vector to [logits](term:logits) and a probability for every token, and through [attention](skill:4.1), where each position looks back at the earlier ones.

:::fog
How the vocabulary is built, and what the layers between attention blocks do, are still ahead.
:::

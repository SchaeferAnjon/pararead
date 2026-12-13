// 样本论文的文字（虚构的研究，写给端到端脚本用）。脚本要找的字从这里引（sample/index.mjs），不在脚本里另写一份。

export const A = {
  title: ['Streaming Graph Attention for', 'Wearable Stress Detection'],
  authors: 'Mira Holt, Jonas Petrov, Lena Okafor',
  affil: 'Institute for Embedded Sensing, Example University',
  blocks: [
    {
      abstract:
        'Wearable sensors make it possible to detect acute stress while people go about their day, but the models that work best in the laboratory are too large to run on a wristband. We present StreamGAT, a graph attention network that treats each physiological channel as a node and updates attention weights as new samples arrive. On a public driving dataset StreamGAT reaches 91.4 percent accuracy while using 38 kilobytes of memory, which is small enough for a low-power microcontroller. We also show that the learned attention weights point to the channels that physiologists already associate with stress.'
    },
    { h: '1 INTRODUCTION' },
    {
      p: 'Stress changes heart rate, skin conductance and breathing within seconds, and a device that notices these changes early can remind a driver to take a break before attention narrows [1]. Laboratory studies detect stress reliably with deep networks that look at many minutes of signal at once [2]. Such networks need hundreds of kilobytes of weights and a full window of past samples, so they run on a phone or a server rather than on the sensor itself.'
    },
    {
      p: 'Sending raw signals to a phone costs energy and fails whenever the radio link drops. The memory wall of small microcontrollers is the main obstacle: a typical wristband chip has 64 kilobytes of working memory, which must also hold the operating system and the radio stack [3]. A detector that lives on the sensor therefore has to keep only a short summary of the past and update it one sample at a time.'
    },
    {
      p: 'We make three contributions. First, we model the sensor channels as a small graph whose edges carry attention weights, and we derive an update rule that refreshes these weights from a running summary instead of a full window. Second, we show that the resulting model, StreamGAT, matches the accuracy of a windowed graph attention network on a public driving dataset [4]. Third, we analyse the attention weights and find that the model relies on skin conductance and heart rate variability, in line with earlier physiological work [5].'
    },
    {
      p: 'The rest of the paper is organised as follows. Section 2 reviews stress detection on wearables and graph neural networks. Section 3 describes the streaming attention update. Section 4 reports accuracy, memory and energy on the driving dataset, and Section 5 discusses limits of the approach and directions for future work.'
    },
    { h: '2 RELATED WORK' },
    {
      p: 'Early stress detectors used hand-crafted features such as the mean heart rate, the number of skin conductance responses and the ratio of low to high frequency power in heart rate variability [5]. These features are cheap to compute and easy to explain, but they ignore how channels influence each other over time.'
    },
    {
      p: 'Recurrent and convolutional networks learn such interactions from data and improve accuracy by several points [2], [6]. Graph neural networks go one step further and make the relations between channels explicit: graph attention lets each node weigh its neighbours by learned scores [7]. A key strength of attention is that the weights can be inspected after training, which matters for a health device that must explain its alarms.'
    },
    {
      p: 'Work on tiny machine learning compresses networks through quantisation and pruning so that they fit on microcontrollers [3]. Our approach is complementary: instead of shrinking a windowed model after training, we design the model so that it never needs the window at all.'
    },
    {
      p: 'Streaming variants of recurrent networks keep a hidden state and update it with each sample, which also avoids a window. Their state, however, mixes all channels into one vector, so the relation between two specific signals cannot be read out. StreamGAT keeps one summary per channel and makes the relations explicit through attention, which is what allows the explanations discussed in Section 5.'
    },
    { h: '3 METHOD' },
    {
      p: 'Each of the C sensor channels is a node of a fully connected graph. At time t node i holds a feature vector h_i that summarises the recent history of its channel. Following graph attention networks [7], the score between nodes i and j is computed from the concatenation of their projected features:'
    },
    {
      eq: [
        ['e', 'F3'],
        ['ij', 'F3', 8, -3],
        [' = LeakyReLU( a', 'F1'],
        ['T', 'F3', 8, 5],
        [' [ W h', 'F1'],
        ['i', 'F3', 8, -3],
        [' || W h', 'F1'],
        ['j', 'F3', 8, -3],
        [' ] )', 'F1']
      ],
      n: 1
    },
    {
      p: 'The scores are normalised with a softmax over the neighbours of i to give the attention weights, and the new feature of node i is the weighted sum of its projected neighbours passed through a nonlinearity:'
    },
    {
      eq: [
        ['h', 'F3'],
        ["i'", 'F3', 8, -3],
        [' = ', 'F1'],
        ['s', 'F4'],
        ['( ', 'F1'],
        ['S', 'F4', 13],
        ['j', 'F3', 8, -3],
        [' a', 'F4'],
        ['ij', 'F3', 8, -3],
        [' W h', 'F1'],
        ['j', 'F3', 8, -3],
        [' )', 'F1']
      ],
      n: 2
    },
    {
      p: 'In a windowed model the features h_i are recomputed from the whole window at every step. StreamGAT instead keeps an exponential moving summary for every channel and refreshes it with each new sample, so the memory needed does not grow with the length of the history. Figure 1 shows the pipeline from raw samples to the stress score.'
    },
    { fig: 'Fig. 1. Overview of StreamGAT. Each sensor channel updates its summary with every new sample, attention weights are refreshed from the summaries, and a small classifier turns the pooled features into a stress score.' },
    {
      p: 'The classifier is a single linear layer on the mean of the node features. All weights are stored as 8-bit integers. We train the model offline on full recordings and then run the same update rule on the device, so training and deployment see exactly the same computation.'
    },
    {
      p: 'The moving summary of channel i is updated as s_i = (1 - b) s_i + b x_i, where x_i is the newest sample and b sets how quickly old samples are forgotten. We use b = 0.05 at a sampling rate of 100 hertz, which corresponds to a time constant of about 0.2 seconds for fast channels. Slow channels such as wrist temperature are first downsampled to one hertz so that the same constant covers twenty seconds of history.'
    },
    {
      p: 'Attention weights are recomputed only every tenth sample. Between two refreshes the classifier reuses the last weights, which cuts the cost of an update by a factor of six without a measurable loss in accuracy. The refresh interval is a parameter that a device can lower when the battery is full and raise when it runs low.'
    },
    { h: '4 EXPERIMENTS' },
    {
      p: 'We evaluate on a public driving dataset with recordings from 17 drivers who drove through city traffic, on a highway and at rest [4]. Each recording contains heart rate, skin conductance, respiration and wrist temperature. We use leave-one-driver-out validation, so the model is always tested on a person it has not seen.'
    },
    {
      table: {
        cap: 'TABLE I. Accuracy and memory on the driving dataset.',
        rows: [
          ['Model', 'Acc. (%)', 'Mem.', 'Window'],
          ['Features + SVM', '83.2', '4 KB', '60 s'],
          ['CNN [6]', '89.7', '410 KB', '60 s'],
          ['GAT [7]', '91.9', '260 KB', '60 s'],
          ['StreamGAT', '91.4', '38 KB', 'none']
        ]
      }
    },
    {
      p: 'Table I compares StreamGAT with a feature-based detector, a convolutional network and a windowed graph attention network. StreamGAT loses half a point of accuracy against the windowed model but needs only a seventh of its memory and no window at all. On a low-power microcontroller one update takes 1.8 milliseconds, so the detector can follow signals sampled at 100 hertz while the chip sleeps most of the time.'
    },
    {
      p: 'The attention weights show which channels the model trusts. Averaged over all drivers, skin conductance receives the largest weight during city driving, while heart rate variability dominates on the highway. Respiration matters mostly at rest, where the other signals are flat.'
    },
    {
      p: 'Energy was measured on a development board with a current probe. With the radio switched off and one update every ten milliseconds, the board draws 1.1 milliwatts on average, of which StreamGAT accounts for 0.3 milliwatts. Sending the raw signals to a phone instead would cost about 4 milliwatts for the radio alone, so running the detector on the sensor extends battery life by roughly a factor of three.'
    },
    {
      p: 'We also varied the number of attention heads. One head already reaches 90.8 percent accuracy, two heads reach 91.4 percent, and four heads bring no further gain while doubling the memory for attention parameters. All results in Table I therefore use two heads.'
    },
    { h: '5 DISCUSSION' },
    {
      p: 'The small loss in accuracy comes from the moving summary, which forgets slow trends faster than a sixty second window. A second summary with a longer time constant would recover part of this loss at the cost of a few more kilobytes. We did not study people with heart conditions or medication that changes heart rate, and the model may need to be adapted for them.'
    },
    {
      p: 'Leave-one-driver-out validation is strict but still uses drivers from a single study. People differ in how strongly their bodies react to stress, and a model trained on one population may set its alarm threshold too low or too high for another. A short calibration phase, in which the device records a few minutes of rest, could adapt the threshold to each wearer.'
    },
    {
      p: 'Because the attention weights are cheap to read out, the device can explain an alarm by naming the channel that triggered it. In a pilot with six drivers, explanations of this kind made people more willing to take the suggested break [8].'
    },
    { h: '6 CONCLUSION' },
    {
      p: 'StreamGAT shows that graph attention can run on a wearable sensor when the model keeps a running summary instead of a window of past samples. It reaches almost the accuracy of a windowed model with a seventh of the memory, and its attention weights explain which signals drive each decision.'
    },
    {
      refs: [
        '[1] J. C. Prinet and N. B. Sarter, The effects of high stress on attention, in Proc. Human Factors and Ergonomics Society, 2015.',
        '[2] P. Schmidt et al., Introducing a multimodal dataset for wearable stress and affect detection, in Proc. ICMI, 2018.',
        '[3] C. Banbury et al., Benchmarking tiny machine learning systems, arXiv preprint, 2021.',
        '[4] J. A. Healey and R. W. Picard, Detecting stress during real-world driving tasks using physiological sensors, IEEE Trans. ITS, 2005.',
        '[5] M. Malik et al., Heart rate variability: standards of measurement and clinical use, Circulation, 1996.',
        '[6] A. Ghosh and S. Rao, Convolutional stress detection on wrist signals, in Proc. EMBC, 2019.',
        '[7] P. Velickovic et al., Graph attention networks, in Proc. ICLR, 2018.',
        '[8] L. Okafor and M. Holt, Explaining stress alarms to drivers: a pilot study, Example Workshop, 2024.'
      ]
    }
  ]
}

export const B = {
  columns: 1,
  title: ['Attentional Narrowing Under Acute Stress:', 'A Pilot Study'],
  authors: 'Lena Okafor, Mira Holt',
  affil: 'Institute for Embedded Sensing, Example University',
  blocks: [
    {
      abstract:
        'Under acute stress people tend to focus on a few central cues and miss information at the edge of their attention. We report a pilot study with twelve participants who monitored a simulated cockpit while a stressor was switched on and off. Detection of peripheral warnings dropped from 92 to 71 percent under stress, while central warnings were unaffected.'
    },
    { h: '1 INTRODUCTION' },
    {
      p: 'Attentional narrowing describes how stress reduces the range of cues that a person attends to. It has been reported for pilots, drivers and surgeons, but most studies use a single stressor and a single task. We ask whether the effect appears when the stressor is switched on and off within one session, as happens in real work.'
    },
    {
      p: 'Earlier work explained narrowing by limited capacity: when stress consumes part of working memory, less remains for cues that seem unimportant. Another view holds that stress shifts priorities towards cues that look urgent. Both accounts predict that peripheral information suffers first, but they differ in how quickly attention should widen again once the stressor stops.'
    },
    { h: '2 METHOD' },
    {
      p: 'Twelve participants monitored six gauges on a screen. Two gauges were in the centre and four at the edges. Warnings appeared on random gauges every few seconds and had to be acknowledged with a key press. In stress blocks a loud alarm sounded at random times and participants were told that their performance was being ranked.'
    },
    {
      p: 'Each session lasted forty minutes and alternated five minute calm and stress blocks. Heart rate was recorded with a chest strap. After every block participants rated their stress on a scale from one to seven. No participant reported earlier experience with cockpit simulators.'
    },
    { h: '3 RESULTS' },
    {
      p: 'Participants acknowledged 92 percent of peripheral warnings in calm blocks and 71 percent in stress blocks. Central warnings were acknowledged in 97 and 96 percent of cases. Response times for central warnings did not change. Heart rate rose by eleven beats per minute on average during stress blocks.'
    },
    {
      p: 'Performance on peripheral warnings recovered within about forty seconds after a stress block ended, which is faster than predicted by the capacity account. Self-rated stress followed the same pattern and returned to calm levels within one minute.'
    },
    { h: '4 CONCLUSION' },
    {
      p: 'Even short periods of stress narrow attention towards central cues. Interfaces for safety critical work should place important warnings in the centre or repeat them there when stress is detected.'
    }
  ]
}

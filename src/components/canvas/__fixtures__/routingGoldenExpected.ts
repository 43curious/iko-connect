import type { RoutedEdge } from '../geometry';

export const routingGoldenExpected: RoutedEdge[][] = [
  [
    {
      id: 'lane-a',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 100
        },
        {
          x: 144,
          y: 100
        },
        {
          x: 144,
          y: -24
        },
        {
          x: 664,
          y: -24
        },
        {
          x: 664,
          y: 100
        },
        {
          x: 720,
          y: 100
        }
      ],
      path: 'M0,100 H144 V-24 H664 V100 H720',
      crossings: [
        {
          point: {
            x: 672,
            y: 100
          },
          withEdgeId: 'lane-c',
          segmentIndex: 4
        }
      ]
    },
    {
      id: 'lane-b',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 180
        },
        {
          x: 288,
          y: 180
        },
        {
          x: 288,
          y: 252
        },
        {
          x: 680,
          y: 252
        },
        {
          x: 680,
          y: 180
        },
        {
          x: 720,
          y: 180
        }
      ],
      path: 'M0,180 H288 V252 H680 V180 H720',
      crossings: [
        {
          point: {
            x: 672,
            y: 252
          },
          withEdgeId: 'lane-c',
          segmentIndex: 2
        }
      ]
    },
    {
      id: 'lane-c',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 260
        },
        {
          x: 672,
          y: 260
        },
        {
          x: 672,
          y: 60
        },
        {
          x: 720,
          y: 60
        }
      ],
      path: 'M0,260 H672 V60 H720',
      crossings: [
        {
          point: {
            x: 672,
            y: 100
          },
          withEdgeId: 'lane-a',
          segmentIndex: 1
        },
        {
          point: {
            x: 672,
            y: 252
          },
          withEdgeId: 'lane-b',
          segmentIndex: 1
        }
      ]
    }
  ],
  [
    {
      id: 'c',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 100
        },
        {
          x: 404,
          y: 100
        },
        {
          x: 404,
          y: 220
        },
        {
          x: 480,
          y: 220
        }
      ],
      path: 'M0,100 H404 V220 H480',
      crossings: []
    },
    {
      id: 'a',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 100
        },
        {
          x: 404,
          y: 100
        },
        {
          x: 404,
          y: 220
        },
        {
          x: 480,
          y: 220
        }
      ],
      path: 'M0,100 H404 V220 H480',
      crossings: []
    },
    {
      id: 'b',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 100
        },
        {
          x: 404,
          y: 100
        },
        {
          x: 404,
          y: 220
        },
        {
          x: 480,
          y: 220
        }
      ],
      path: 'M0,100 H404 V220 H480',
      crossings: []
    }
  ],
  [
    {
      id: 'manual',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 40
        },
        {
          x: 120,
          y: 40
        },
        {
          x: 120,
          y: 20
        },
        {
          x: 144,
          y: 20
        },
        {
          x: 144,
          y: 300
        },
        {
          x: 400,
          y: 300
        },
        {
          x: 432,
          y: 300
        },
        {
          x: 432,
          y: 260
        },
        {
          x: 520,
          y: 260
        }
      ],
      path: 'M0,40 H120 V20 H144 V300 H400 H432 V260 H520',
      crossings: [
        {
          point: {
            x: 360,
            y: 300
          },
          withEdgeId: 'vertical',
          segmentIndex: 4
        }
      ]
    },
    {
      id: 'vertical',
      status: 'routed',
      points: [
        {
          x: 360,
          y: -80
        },
        {
          x: 360,
          y: 16
        },
        {
          x: 408,
          y: 16
        },
        {
          x: 408,
          y: 216
        },
        {
          x: 360,
          y: 216
        },
        {
          x: 360,
          y: 380
        }
      ],
      path: 'M360,-80 V16 H408 V216 H360 V380',
      crossings: [
        {
          point: {
            x: 360,
            y: 300
          },
          withEdgeId: 'manual',
          segmentIndex: 4
        }
      ]
    }
  ],
  [
    {
      id: 'a-loop',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 0
        },
        {
          x: 32,
          y: 0
        },
        {
          x: 32,
          y: -40
        },
        {
          x: -40,
          y: -40
        },
        {
          x: -40,
          y: 40
        },
        {
          x: 32,
          y: 40
        },
        {
          x: 32,
          y: 0
        },
        {
          x: 0,
          y: 0
        }
      ],
      path: 'M0,0 H32 V-40 H-40 V40 H32 V0 H0',
      crossings: [
        {
          point: {
            x: 32,
            y: 32
          },
          withEdgeId: 'b-exit',
          segmentIndex: 5
        }
      ]
    },
    {
      id: 'b-exit',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 8
        },
        {
          x: -32,
          y: 8
        },
        {
          x: -32,
          y: 32
        },
        {
          x: 72,
          y: 32
        },
        {
          x: 72,
          y: 8
        },
        {
          x: 100,
          y: 8
        }
      ],
      path: 'M0,8 H-32 V32 H72 V8 H100',
      crossings: [
        {
          point: {
            x: 32,
            y: 32
          },
          withEdgeId: 'a-loop',
          segmentIndex: 2
        }
      ]
    }
  ],
  [
    {
      id: 'impossible',
      status: 'routed',
      points: [
        {
          x: 0,
          y: 80
        },
        {
          x: 400,
          y: 80
        }
      ],
      path: 'M0,80 H400',
      crossings: [],
      blocked: true
    }
  ]
];

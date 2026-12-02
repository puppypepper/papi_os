# papi_os Learning Roadmap

[インタラクティブ版](https://puppypepper.github.io/papi_os/) / [Boot Datasheet](https://puppypepper.github.io/papi_os/boot-and-bus.html)

目標は、自作ネットワークスタックを使うRustアプリからHTTP通信し、最終的に通信・メモリ・タスクの実行を可視化する学習用OSを作ること。

最初はQEMUの1種類のNIC、固定IPv4、ローカルHTTPサーバー。Rustアプリはカーネル内の`no_std`タスクから始める。独立ELF・ring 3・DNSは発展課題。一般のRust `std`バイナリがそのまま動くという意味ではない。

予備知識を確認 → 小課題を自分で実装 → テスト・ログ・pcapで検証 → 自分の言葉で説明、の順に進める。AIには調査・解説・レビューを頼み、必要に応じてヒントから疑似コード、コメント付き最小例へと助けを増やす。

## 現在地

ソース確認: [4a60e67](https://github.com/puppypepper/papi_os/tree/4a60e67) / 2026-12-03。実装ありはソース上の観察で、QEMUでの検証済みを意味しない。

- 既存: シリアル、GDT/IDT/PIC、timer/keyboard handler、paging、frame/heap allocator、async executor、PCI scan。
- 要確認: executorのPending再キュー・重複wake・idle復帰後の継続、IRQとlock、時刻の換算。
- これから: QEMU起動テスト、NIC driver、protocol stack、通信アプリ、ELF/user mode、実行trace viewer。

## 順序と分岐

F01 → F03 → N01 → N02 → N03 → N04 → N05 → R01 → R02 → R03 → R04 がローカルHTTPまでの主経路。

F02とV01は後から取り組める補助課題。まずF03でNICの型番・BARを確認し、pollingでの送受信へ進む。待機・再開や時刻で困ったらF02の必要な項目だけ参照する。V01はUDPが動き、可視化に取り組む時に戻る。

R01からELF loaderのR06へ分岐できる。R07はR06とR04、V02はV01とR04、最終V03はV02とR07を前提にする。R05のDNSはHTTP後の発展課題。

セッション数は予算の目安で、完了の予測ではない。1セッションで終わらない課題はさらに分ける。

## F01 いまのカーネルを説明する

ソースに実装あり / 目安: 1〜2セッション / 前提: なし

起動からGDT・IDT・PIC・paging・heap・PCI・executorまでを、自分の言葉でつなげる。実装があることと、動作を検証したことを区別する。

### 先に学ぶこと

- 物理アドレスと仮想アドレス
- 例外とハードウェア割り込み
- Future・poll・Waker

### 小課題

- [ ] kernel_mainの初期化順を紙に描く
- [ ] cargo runのログと各初期化処理を対応づける
- [ ] heap・page mappingのデモを説明する

### 成功条件

- [ ] シリアルにkernel bootedが出ることを確認する
- [ ] 割り込みを有効化する前に必要な準備を説明する
- [ ] 現在のexecutorがPendingとwakeをどう扱うか説明する

説明してみる: NICのDMAにBoxのポインタをそのまま渡すと、なぜ危険？

今回の範囲: ここで全面リファクタリングしない。まず現在の挙動を記録する。

可視化への種まき: 既存のBoot Datasheetと実際の起動ログを照らし合わせる。

### 資料とコード

- [Writing an OS in Rust / Async/Await](https://os.phil-opp.com/async-await/): Executors and Wakers・Executor with Waker Support。Pendingとwakeの役割を読む。
- [Rust / no_std](https://doc.rust-lang.org/reference/names/preludes.html#the-no_std-attribute): core・alloc・stdの違い。一般のRustバイナリがそのまま動くわけではない。
- [src/main.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/main.rs)
- [src/arch/x86_64/interrupts.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/interrupts.rs)
- [src/memory/page_mapper.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/memory/page_mapper.rs)
- [src/task/executor/btree_map_executor.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task/executor/btree_map_executor.rs)

## F02 壊れたら気づける土台（補助・後でOK）

一部あり・要確認 / 目安: 3〜5セッション / 前提: F01

QEMUの起動成功・panic・タイムアウトを自動で判定する。ネットワーク処理が必要とする時刻と、休眠したタスクの再開を確認する。

### 先に学ぶこと

- QEMUの終了コード
- 単調増加時刻とtimer tick
- lost wakeupと割り込み中のロック

### 小課題

- [ ] ヘッドレス起動とタイムアウトの確認手順を作る
- [ ] Pendingを無条件に再キューする挙動とwake時の重複を整理する
- [ ] idleから起床後もpollを続ける実行ループを設計する
- [ ] timerの設定とtickから時刻への換算を確認する

### 成功条件

- [ ] 成功・意図したpanic・ハングを別々に判定できる
- [ ] 一度休眠したFutureが外部イベントで再開する
- [ ] 待機中のbusy loopとIRQによるロックのデッドロックを避ける

説明してみる: queueが空なのを見てからhltするまでにwakeが来ると、何が起こる？

今回の範囲: NICの確認・pollingでの送受信を先に進めてよい。待機・再開や時刻が必要になった時に、該当項目だけ取り組む。SMPは後。

可視化への種まき: poll → Pending → idle → IRQ → wake → pollの時系列を残す。

### 資料とコード

- [Writing an OS in Rust / Testing](https://os.phil-opp.com/testing/): Exiting QEMU・Timeouts・Integration Tests。現在のbootloader 0.9系との違いを確認する。
- [Writing an OS in Rust / Async/Await](https://os.phil-opp.com/async-await/): Executors and Wakers・Executor with Waker Support。Pendingとwakeの役割を読む。
- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- [src/task/executor/btree_map_executor.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task/executor/btree_map_executor.rs)
- [src/task/waker/task_waker.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task/waker/task_waker.rs)
- [src/arch/x86_64/interrupts.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/interrupts.rs)
- [Cargo.toml](https://github.com/puppypepper/papi_os/blob/4a60e67/Cargo.toml)
- [.github/workflows/lint.yml](https://github.com/puppypepper/papi_os/blob/4a60e67/.github/workflows/lint.yml)

## F03 NICを1種類に決める

一部あり・要確認 / 目安: 2〜3セッション / 前提: F01

QEMUのNICモデルを明示し、vendor/device IDから仕様書を特定する。既存のBAR0ログを、実際に使える資源情報にする。

### 先に学ぶこと

- PCI configuration space
- I/O BARとMMIO BAR・64-bit BAR
- NICモデルとネットワークバックエンド

### 小課題

- [ ] QEMUのNICを明示する。最初の候補はe1000
- [ ] PCI IDとBARのtype・base addressを記録する
- [ ] user networkingとfilter-dumpによるpcap保存を試す

### 成功条件

- [ ] 毎回同じNICのPCI IDを発見できる
- [ ] BARの属性ビットとアドレスを区別できる
- [ ] NICなしの場合も安全にログを出して続行する

説明してみる: BAR0の生のu32を、そのままレジスタのアドレスとして使える？

今回の範囲: 最初は1機種。e1000とvirtioを同時に実装しない。macOSではTAPを必須条件にしない。

可視化への種まき: PCIのBDF・BAR・CPU側のアドレス・NICの関係を図にする。

### 資料とコード

- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- [Intel / 8254x Software Developer’s Manual](https://www.intel.com/content/dam/doc/manual/pci-pci-x-family-gbe-controllers-software-dev-manual.pdf): 選んだPCI device IDが対象かを確認し、PCI BAR・Receive・Transmitのレジスタとdescriptorを読む。
- [OASIS / Virtio 1.2](https://docs.oasis-open.org/virtio/virtio/v1.2/virtio-v1.2.html): PCI transport・Virtqueues・Network Device。virtioを選んだ場合に読む。
- [src/arch/x86_64/pci.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/pci.rs)
- [src/main.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/main.rs)
- [Cargo.toml](https://github.com/puppypepper/papi_os/blob/4a60e67/Cargo.toml)

## N01 CPUとNICでメモリを共有する

これから作る / 目安: 3〜5セッション / 前提: F03

MMIOレジスタとDMAバッファを区別し、NICに渡す物理アドレス・配置・寿命・所有権を決める。

### 先に学ぶこと

- volatileとメモリ順序の違い
- 物理連続性・alignment
- descriptorの所有権移動

### 小課題

- [ ] MMIOのmapping・サイズ・cache属性を仕様から決める
- [ ] 物理フレームを使うDMAバッファの最小設計を紙に描く
- [ ] CPU → device → CPUの所有権と必要なbarrierを明記する

### 成功条件

- [ ] NICに渡すアドレスが物理アドレスであることを確かめる
- [ ] deviceが参照中のバッファを解放・再利用しない
- [ ] volatileだけでDMA同期が完了しない理由を説明する

説明してみる: 仮想的に連続したVecは、物理的にも連続している？

今回の範囲: 最初は固定サイズ・少数のバッファ。汎用DMA allocatorの完成を先に目指さない。

可視化への種まき: descriptorとbufferを結び、CPU/NICのどちらが所有しているか色で表す。

### 資料とコード

- [Intel / 8254x Software Developer’s Manual](https://www.intel.com/content/dam/doc/manual/pci-pci-x-family-gbe-controllers-software-dev-manual.pdf): 選んだPCI device IDが対象かを確認し、PCI BAR・Receive・Transmitのレジスタとdescriptorを読む。
- [Intel / Software Developer Manuals](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html): Volume 3の保護・paging・割り込み・system call関連。対象CPUの仕様を確認する。
- [src/memory/frame_allocator.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/memory/frame_allocator.rs)
- [src/memory/page_mapper.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/memory/page_mapper.rs)
- [src/arch/x86_64/pci.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/pci.rs)

## N02 最初のフレームを送受信する

これから作る / 目安: 4〜8セッション / 前提: N01

NICのreset・MAC取得・TX/RX ring初期化を順に確かめ、pollingでフレームを送受信する。

### 先に学ぶこと

- descriptor ring・head/tail
- bus mastering・device reset
- 受信長とbuffer capacity

### 小課題

- [ ] 型番に合う初期化手順と必要なPCI設定を書き出す
- [ ] TXを1枚送って完了descriptorとpcapを確かめる
- [ ] RXを1枚受け取り長さを検査してからログに出す

### 成功条件

- [ ] MAC addressとlink状態を記録する
- [ ] pcapに自分が送ったフレームが現れる
- [ ] RX bufferを返却して複数回受信できる

説明してみる: descriptorを置いただけでNICは送信を開始する？

今回の範囲: 最初はpolling。IRQ化・複数queue・高速化はTX/RXが見えてから。

可視化への種まき: ringのhead/tail・buffer・送受信カウンタの変化を記録する。

### 資料とコード

- [Intel / 8254x Software Developer’s Manual](https://www.intel.com/content/dam/doc/manual/pci-pci-x-family-gbe-controllers-software-dev-manual.pdf): 選んだPCI device IDが対象かを確認し、PCI BAR・Receive・Transmitのレジスタとdescriptorを読む。
- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- [src/arch/x86_64/pci.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/pci.rs)
- 配置候補: src/drivers/（新規予定）

## N03 EthernetとARPを自分で書く

これから作る / 目安: 3〜4セッション / 前提: N02

byte sliceからEthernet/ARPを読み書きし、QEMU側の隣接ノードのMACを解決する。

### 先に学ぶこと

- network byte order
- broadcastとEtherType
- ARP cache・期限・再試行

### 小課題

- [ ] 境界検査付きのEthernet/ARP parserをホスト上で書く
- [ ] 固定IPでARP requestを送る
- [ ] ARP replyを検証してcacheへ登録する

### 成功条件

- [ ] pcapでrequest/replyの対応を確認する
- [ ] 短いフレーム・異なるprotocol typeを安全に破棄する
- [ ] 相手が応答しなくても有限時間で失敗する

説明してみる: 別サブネットのIPへ送るとき、ARPする対象は誰？

今回の範囲: 固定IPと1つの経路から開始。packed structへの無検証castを避ける。

可視化への種まき: ARP cacheの空 → 問い合わせ中 → 解決済みの変化を追う。

### 資料とコード

- [RFC 826 / ARP](https://www.rfc-editor.org/rfc/rfc826.html): Packet formatとPacket Reception。MACとIPv4の対応づけを追う。
- [smoltcp / 参照実装](https://github.com/smoltcp-rs/smoltcp): 自作する層の設計・テストを比較するために読む。丸ごと採用する必要はない。
- 配置候補: src/net/ethernet.rs・src/net/arp.rs（新規予定）

## N04 IPv4とICMPで応答する

これから作る / 目安: 3〜5セッション / 前提: N03

IPv4の長さとchecksumを検証し、制御できる相手とICMP Echoを交換する。

### 先に学ぶこと

- IHL・total length・TTL
- 1の補数checksum
- 宛先判定・fragment flags

### 小課題

- [ ] IPv4 headerとchecksumをホスト上のfixtureで試す
- [ ] 自分宛てのICMP Echoへreplyする
- [ ] QEMU user networkingの制約を踏まえて試験経路を記録する

### 成功条件

- [ ] 正常なEcho request/replyがpcapで対応する
- [ ] 不正な長さとchecksumを破棄する
- [ ] 未対応のfragmentを明示的に破棄する

説明してみる: Ethernetの受信サイズとIPv4 total lengthが違う場合は？

今回の範囲: 断片再構成は後。user networkingでホストからguestへ直接pingできると仮定しない。

可視化への種まき: Ethernet → IPv4 → ICMPを展開してheaderとpayloadを指し示す。

### 資料とコード

- [RFC 791 / IPv4](https://www.rfc-editor.org/rfc/rfc791.html): §3.1 Internet Header Format。最初は断片化パケットを明示的に破棄する。
- [RFC 792 / ICMP](https://www.rfc-editor.org/rfc/rfc792.html): Echo or Echo Reply Messageとchecksum。
- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- 配置候補: src/net/ipv4.rs・src/net/icmp.rs（新規予定）

## N05 ホストとUDPで会話する

これから作る / 目安: 3〜4セッション / 前提: N04

guestからホスト側のecho helperへ文字列を送り、返信を受け取る。動作コマンドとpcapを1セットで残す。

### 先に学ぶこと

- portとsocket
- UDP length・pseudo-header
- timeoutとdatagramの境界

### 小課題

- [ ] ホスト側の小さなUDP echo helperを用意する
- [ ] send_to/recv_fromの最小APIを設計する
- [ ] 固定IPとportで送信・受信・timeoutを試す

### 成功条件

- [ ] 送信した文字列と返信が一致する
- [ ] port違い・不正な長さを処理できる
- [ ] 再起動して同じ手順で往復を再現できる

説明してみる: UDPの送信成功は、相手の受信成功を意味する？

今回の範囲: DHCP・DNS・socket互換性は後。初回は固定IP。

可視化への種まき: app → UDP → IPv4 → Ethernet → NICを1つのpacket IDで追う。

### 資料とコード

- [RFC 768 / UDP](https://www.rfc-editor.org/rfc/rfc768.html): Format・Fields。lengthとIPv4 pseudo-headerのchecksumを確認する。
- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- 配置候補: src/net/udp.rs・ホスト側のecho helper（新規予定）

## R01 小さなRustアプリを動かす

これから作る / 目安: 3〜5セッション / 前提: N05

通信の利用側をカーネル初期化から切り離し、no_stdのRustアプリをexecutor上で動かす。独立したELFやstd対応は後の目標。

### 先に学ぶこと

- core・alloc・std
- Futureと非同期I/O
- アプリAPIとカーネルの責務

### 小課題

- [ ] hello/UDPアプリの入口と利用APIを決める
- [ ] 受信待ちとtimeoutをFutureとして扱う
- [ ] 2つのタスクを起動して一方の待機中も他方が進むことを試す

### 成功条件

- [ ] アプリ側がNIC registerやdescriptorに触れない
- [ ] 待機がCPUを占有せず返信で再開する
- [ ] 通信失敗をpanicではなくResultで扱える

説明してみる: async関数を呼ぶだけで処理は実行される？

今回の範囲: この段階はkernelと同じaddress space。任意のRust/stdバイナリ実行ではない。

可視化への種まき: Futureの待機理由と起床イベントをpacket IDにつなげる。

### 資料とコード

- [Rust / no_std](https://doc.rust-lang.org/reference/names/preludes.html#the-no_std-attribute): core・alloc・stdの違い。一般のRustバイナリがそのまま動くわけではない。
- [Writing an OS in Rust / Async/Await](https://os.phil-opp.com/async-await/): Executors and Wakers・Executor with Waker Support。Pendingとwakeの役割を読む。
- [src/task.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task.rs)
- [src/task/executor/btree_map_executor.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task/executor/btree_map_executor.rs)
- 配置候補: src/apps/（新規予定）

## R02 TCPの接続を成立させる

これから作る / 目安: 5〜8セッション / 前提: R01

制御されたローカル環境で1接続のactive openと少量のデータ転送・closeを観測する。

### 先に学ぶこと

- 3-way handshake・TCP states
- sequence/ack number・SYN/FIN
- TCP checksum・MSS option

### 小課題

- [ ] 状態遷移表と入力イベントを先に書く
- [ ] ホスト上でsegment parserとseq計算を試す
- [ ] SYN → SYN-ACK → ACKとデータ・closeをpcapで追う

### 成功条件

- [ ] 両端のsequence/ackが説明できる
- [ ] TCP header/optionsの長さを検査する
- [ ] RST・接続timeoutを処理できる

説明してみる: SYNとFINもsequence numberを消費するのはなぜ？

今回の範囲: 1接続・ローカル限定の学習実装。handshake成功だけでTCP完成とはしない。

可視化への種まき: 状態機械とsequence diagramを、同じイベントから描く。

### 資料とコード

- [RFC 9293 / TCP](https://www.rfc-editor.org/rfc/rfc9293.html): §3.1 Header Format・§3.3 State Machine・§3.4 Sequence Numbers・§3.5 Establishing a Connection。
- [smoltcp / 参照実装](https://github.com/smoltcp-rs/smoltcp): 自作する層の設計・テストを比較するために読む。丸ごと採用する必要はない。
- 配置候補: src/net/tcp/（新規予定）

## R03 欠けても、分かれても届ける

これから作る / 目安: 6〜10セッション / 前提: R02

再送・重複・順序逆転・分割受信を扱い、アプリへ順序のあるbyte streamを提供する。

### 先に学ぶこと

- 再送queue・RTO
- 受信window・backpressure
- 重複ACK・sequence number wrap

### 小課題

- [ ] 仮想時計と損失を注入できるホスト上のテストを作る
- [ ] 再送timer・重複排除・順序の復元を実装する
- [ ] flow controlと外部通信前のcongestion controlを設計する

### 成功条件

- [ ] パケットを落としてもデータが二重にアプリへ届かない
- [ ] 順序逆転・分割・切断を試験できる
- [ ] 再送は有限に打ち切り、buffer上限を守る

説明してみる: 1回のsendと1回のrecvが対応しないのはなぜ？

今回の範囲: ローカルの適合範囲を明記。外部公開前にRFCの未実装要件を洗い出す。

可視化への種まき: 未ACK byte範囲・再送timer・受信windowを時間軸に並べる。

### 資料とコード

- [RFC 9293 / TCP](https://www.rfc-editor.org/rfc/rfc9293.html): §3.1 Header Format・§3.3 State Machine・§3.4 Sequence Numbers・§3.5 Establishing a Connection。
- [RFC 6298 / TCP Retransmission Timer](https://www.rfc-editor.org/rfc/rfc6298.html): §2 RTOの計算・§5 タイマーの管理。まず制御されたLANで学習し、適合範囲を明記する。
- [RFC 5681 / TCP Congestion Control](https://www.rfc-editor.org/rfc/rfc5681.html): §3 Congestion Control Algorithms。外部ネットワークへ進む前の設計項目。
- 配置候補: src/net/tcp/・ホスト用protocol test crate（新規予定）

## R04 RustアプリでHTTP GETする

これから作る / 目安: 3〜5セッション / 前提: R03

自作stackを使うRustアプリが、ホストの制御できるHTTPサーバーにGETを送り、statusとbodyを表示する。

### 先に学ぶこと

- request line・Host・CRLF
- HTTP framingとTCP stream
- Content-Length・close・chunked

### 小課題

- [ ] 固定IP・portのローカルHTTPサーバーを用意する
- [ ] GETとHostを送り、分割されたheader/bodyを読む
- [ ] Content-Length・connection closeを扱い、未対応形式を明示的に拒否する

### 成功条件

- [ ] status 200と期待したbodyを表示する
- [ ] header終端がTCP segmentをまたいでも読める
- [ ] 長さ上限・timeout・不正responseを処理する

説明してみる: HTTP headerの終わりまで届けば、bodyも全部届いている？

今回の範囲: 最初は平文HTTP・ローカル・1 request。HTTPS/TLS、redirect、ブラウザ互換は後。chunkedは対応するか明示的に失敗させる。

可視化への種まき: GETからresponseまでをapp・TCP・IP・NICの各層で同期表示する。

### 資料とコード

- [RFC 9112 / HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112.html): §2 Message・§3 Request Line・§4 Status Line・§6 Message Body。TCPの分割とHTTPの境界は別。
- [RFC 9110 / HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html): GET・Host・Content-Lengthの意味。最初のGETはローカルの制御できるサーバーへ。
- 配置候補: src/apps/http_get.rs・src/net/http.rs（新規予定）

## R05 名前でアクセスする（発展）

これから作る / 目安: 4〜6セッション / 前提: R04

DNSで得たIPv4宛てに通信する。ローカル成功後、gateway・経路・congestion controlなど外部通信の条件を確認する。

### 先に学ぶこと

- DNS message・圧縮名
- gatewayとnext hop
- HTTPとHTTPSの違い

### 小課題

- [ ] UDP DNS queryとID照合を実装する
- [ ] 応答名の圧縮・境界・loopを検査する
- [ ] 接続先とHost headerを分けて扱う

### 成功条件

- [ ] 既知のDNS fixtureを正しく読む
- [ ] NXDOMAIN・timeout・切り詰め応答を区別する
- [ ] TLS未対応のHTTPSを成功扱いにしない

説明してみる: DNSが返すIPと、HTTPのHost headerは同じ情報？

今回の範囲: DHCP・IPv6・TLSは独立した次のテーマ。ネット上の任意のサイトを初回の試験相手にしない。

可視化への種まき: 名前解決 → ARP/経路 → TCP → HTTPの因果をつなぐ。

### 資料とコード

- [RFC 1035 / DNS](https://www.rfc-editor.org/rfc/rfc1035.html): §4 Messages。圧縮ポインタ、境界検査、問い合わせIDと応答の対応を扱う。
- [RFC 5681 / TCP Congestion Control](https://www.rfc-editor.org/rfc/rfc5681.html): §3 Congestion Control Algorithms。外部ネットワークへ進む前の設計項目。
- [RFC 9110 / HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html): GET・Host・Content-Lengthの意味。最初のGETはローカルの制御できるサーバーへ。
- 配置候補: src/net/dns.rs（新規予定）

## R06 別ビルドのRustバイナリを読む（発展）

これから作る / 目安: 5〜8セッション / 前提: R01

自分のOS向けにビルドしたno_stdのELFを、最初はimageに埋め込み、segmentとentry pointを検証して配置する。

### 先に学ぶこと

- ELF program header・PT_LOAD
- linker script・entry point
- stack・BSS・load address

### 小課題

- [ ] ロード先とABIを決めた小さなno_stdプログラムを別ビルドする
- [ ] ELFの境界とsegment範囲・権限・entryを検査する
- [ ] 埋め込みELFを読み、ロードされた内容を確認する

### 成功条件

- [ ] 不正ELFと範囲外entryを拒否する
- [ ] file sizeとmemory sizeの差をzero-fillする
- [ ] kernelと衝突するmappingを拒否する

説明してみる: ELFのsection headerとprogram headerは何が違う？

今回の範囲: filesystem・dynamic linker・Linux ABI互換は後。自分のOS向けno_std ELFから始める。

可視化への種まき: ELF segmentを仮想メモリmapへ配置する様子を示す。

### 資料とコード

- [System V ABI / ELF](https://gabi.xinuos.com/v42/elf/07-pheader.html): Program Header・PT_LOAD。section headerではなくロードに必要なsegmentを読む。
- [Rust / no_std](https://doc.rust-lang.org/reference/names/preludes.html#the-no_std-attribute): core・alloc・stdの違い。一般のRustバイナリがそのまま動くわけではない。
- [src/memory/page_mapper.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/memory/page_mapper.rs)
- 配置候補: src/process/elf.rs・apps/（新規予定）

## R07 ユーザーモードでHTTPを話す（発展）

これから作る / 目安: 8セッション以上・分割推奨 / 前提: R06, R04

ring 3・専用address space・stack・syscall ABIを用意し、独立したRustアプリから通信APIを呼ぶ。

### 先に学ぶこと

- ring 0 / ring 3・page permissions
- syscall・context switch・kernel stack
- user pointerの検証

### 小課題

- [ ] helloとexitだけのuser taskを起動する
- [ ] user memoryのcopyとエラー規約を設計する
- [ ] socket操作をsyscall越しにつなぎHTTP GETを動かす

### 成功条件

- [ ] userの不正アクセスでkernel全体が停止しない
- [ ] userからkernel memoryへアクセスできない
- [ ] 別ビルドのno_stdアプリがHTTP bodyを取得する

説明してみる: userから渡されたポインタを、kernelがそのまま参照してよい？

今回の範囲: std対応はさらに別。独自ABI・対応API・実行形式を明記する。ここは複数の小課題に分ける。

可視化への種まき: user/kernel境界とsyscall・page faultをpacketの流れに接続する。

### 資料とコード

- [Intel / Software Developer Manuals](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html): Volume 3の保護・paging・割り込み・system call関連。対象CPUの仕様を確認する。
- [System V ABI / ELF](https://gabi.xinuos.com/v42/elf/07-pheader.html): Program Header・PT_LOAD。section headerではなくロードに必要なsegmentを読む。
- [src/arch/x86_64/gdt.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/gdt.rs)
- [src/arch/x86_64/interrupts.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/interrupts.rs)
- 配置候補: src/process/・src/syscall/（新規予定）

## V01 出来事に名前をつける（補助・後でOK）

これから作る / 目安: 1〜2セッション / 前提: N05

UDPの往復が動き、もっと内部を追いたくなってから、packet ID・task ID・時刻で出来事を結ぶ最小のevent schemaを決める。

### 先に学ぶこと

- eventとstate snapshot
- 単調時刻・因果関係
- bounded queueとdrop counter

### 小課題

- [ ] boot・poll・wake・packet TX/RXのevent例を紙に書く
- [ ] eventのversion・時刻・ID・種類・payloadを決める
- [ ] 割り込み内でallocや大量printを避ける記録経路を考える

### 成功条件

- [ ] イベントが落ちた事実も記録できる
- [ ] 観測のためにIRQのデッドロックを持ち込まない
- [ ] 時刻の単位とsnapshotとの対応を説明する

説明してみる: ログの行順だけで、出来事の因果関係を決められる？

今回の範囲: HTTPまでの通信実装の前提にしない。可視化に取り組む時に戻り、まず動いている通信のシリアルログから始める。

可視化への種まき: 以降の各milestoneで作る図のための共通語彙を用意する。

### 資料とコード

- [Writing an OS in Rust / Async/Await](https://os.phil-opp.com/async-await/): Executors and Wakers・Executor with Waker Support。Pendingとwakeの役割を読む。
- [src/serial.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/serial.rs)
- [src/task.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/task.rs)
- [src/arch/x86_64/interrupts.rs](https://github.com/puppypepper/papi_os/blob/4a60e67/src/arch/x86_64/interrupts.rs)

## V02 実行を保存して再生する

これから作る / 目安: 4〜6セッション / 前提: V01, R04

QEMUの実行traceをホストで保存し、ブラウザへ読み込んでstep・seek・filterできるようにする。

### 先に学ぶこと

- シリアル/ホストbridge
- 記録再生と実時間表示の違い
- 再生位置と状態の復元

### 小課題

- [ ] trace exportと小さなhost collectorを用意する
- [ ] JSON traceをファイルとして読み込むviewerを作る
- [ ] packet/task IDのfilterとstep・seekを実装する

### 成功条件

- [ ] 同じtraceから同じ表示を再現する
- [ ] 欠損やschema不一致を表示する
- [ ] viewer停止時もkernelの実行が続く

説明してみる: 時刻を巻き戻すとき、画面のstateをどう復元する？

今回の範囲: GitHub Pagesは静的ホスト。QEMUへ直接接続はせず、まずファイルimport。live接続は別のローカルbridgeで扱う。

可視化への種まき: NIC・protocol・taskの3つの時間軸を同じ再生位置で動かす。

### 資料とコード

- [QEMU / Invocation](https://www.qemu.org/docs/master/system/invocation.html): Network optionsのuser・hostfwdと、filter-dump。NICモデルとバックエンドは別の設定。
- [docs/boot-and-bus.html](https://github.com/puppypepper/papi_os/blob/4a60e67/docs/boot-and-bus.html)
- 配置候補: host tools・trace viewer（新規予定）

## V03 触って理解できる学習用OSへ（発展）

これから作る / 目安: 継続的に小課題へ分割 / 前提: V02, R07

RustアプリのHTTP requestからsyscall・scheduler・TCP・IP・DMAまでを、実行traceに基づいて横断的に探索する。

### 先に学ぶこと

- 層をまたぐcorrelation ID
- 実験条件と再現性
- 学習者向けの説明と操作

### 小課題

- [ ] packetクリックで関連task・buffer・headerを表示する
- [ ] loss・delay・不正packetの学習シナリオを用意する
- [ ] 実行の一時停止/stepはQEMU側の制御方法も分けて設計する

### 成功条件

- [ ] HTTP GETの全経路を実際のtraceからたどれる
- [ ] 再送の原因と結果を画面で説明できる
- [ ] 録画の再生・モデルのsimulation・実機制御を区別して表示する

説明してみる: そのアニメーションは、実際の実行の何を証明している？

今回の範囲: このroadmapの図は計画の可視化。kernelの実行を表示しているわけではない。まず1つのHTTPシナリオを深く見えるようにする。

可視化への種まき: packet inspector・memory map・TCP state machine・task timelineを連動させる。

### 資料とコード

- [RFC 9293 / TCP](https://www.rfc-editor.org/rfc/rfc9293.html): §3.1 Header Format・§3.3 State Machine・§3.4 Sequence Numbers・§3.5 Establishing a Connection。
- [RFC 9112 / HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112.html): §2 Message・§3 Request Line・§4 Status Line・§6 Message Body。TCPの分割とHTTPの境界は別。
- [Intel / Software Developer Manuals](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html): Volume 3の保護・paging・割り込み・system call関連。対象CPUの仕様を確認する。
- [docs/boot-and-bus.html](https://github.com/puppypepper/papi_os/blob/4a60e67/docs/boot-and-bus.html)
- 配置候補: 学習用trace viewer・scenario集（新規予定）

## 公開サイトと将来の可視化

このサイトは計画を表示する静的なロードマップで、OSのライブ実行表示ではない。チェックとメモはブラウザ内に保存し、JSONで書き出し・統合できる。実装状況や他の閲覧者とは同期しない。

将来のviewerも、まず実行traceのファイルimportから始める。GitHub PagesだけではローカルQEMUを制御できない。live表示・実行制御には別のhost bridgeが必要。

学習内容の原本は`docs/roadmap-data.js`。このMarkdownは同じデータから作成したテキスト版。

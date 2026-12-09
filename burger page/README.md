# Burger Studio

Página React + Vite que exibe o hambúrguer original da pasta `../Burger`, com o Model Viewer do React Bits: https://reactbits.dev/components/model-viewer

## Executar

```powershell
npm install
npm run dev
```

Abra o endereço exibido pelo Vite, normalmente http://localhost:5173.
Arraste para girar, use Ctrl + rolagem ou dois dedos para aproximar e dê dois cliques para restaurar a vista. Os botões controlam rotação, reinício e tela cheia.

A rotação manual usa quaternion, sem limite de inclinação vertical. O arraste mantém os eixos da tela consistentes após passar pelo topo ou virar o modelo. Arrastar interrompe a animação de entrada e o retorno à vista inicial; a captura do ponteiro é liberada ao cancelar o gesto ou sair da janela. No celular, a área 3D recebe o gesto vertical para girar o modelo.

Clique em **Editar** para abrir o hambúrguer em camadas. Use os botões **+ / −** ou digite a quantidade de carnes, fatias de queijo, folhas de alface, fatias de bacon e rodelas de tomate. Zero retira o ingrediente. As peças adicionais reutilizam as malhas e texturas do modelo, com encaixe individual; a visualização diminui conforme a pilha cresce. **Montar burger** ou **Concluir** fecha a edição com a escolha atual; **Restaurar original** recupera as quantidades originais (2 carnes, 1 queijo, 1 alface, 2 bacons e 3 tomates) e as orientações padrão, mantendo o bacon encorpado e a acomodação física. Os pães permanecem incluídos. A rotação automática pausa durante a edição, e as quantidades são mantidas ao reabrir o editor na mesma página.

`src/components/burger-editor.mjs` agrupa os objetos originais e controla a edição. O gergelim acompanha o pão superior. Primeiro carregamento, conclusão sem mudar quantidades, restauração e reinício da vista usam o mesmo fluxo de porções e física. O bacon encorpado é preparado antes da primeira interação. A preferência por movimento reduzido é respeitada.

Nas quantidades personalizadas, tomate e bacon são distribuídos em camadas com até três peças lado a lado. O queijo é distribuído entre as carnes, com as bordas caindo fora da área de apoio. Sem carne, o queijo permanece acima do pão. A quantidade escolhida permanece exata. O editor separa essas camadas para visualização.

As montagens personalizadas usam as mesmas malhas na edição e na apresentação final. Pães, carnes, queijo e alface partem da geometria original; o tomate mantém sua espessura e recebe apenas a normalização do diâmetro. `src/components/burger-soft-layers.mjs` prepara a versão encorpada do bacon, usada nos dois modos. Concluir não troca os modelos por versões achatadas; a acomodação física deforma essas mesmas malhas, preservando seus UVs.

`src/components/burger-physics.mjs` executa a acomodação ao concluir: gravidade, amortecimento, restrições de flexão e contatos entre superfícies amostradas numa grade. Carnes, alface, bacon, queijo e tomate cedem localmente; as folhas podem se encaixar sem reservar a altura inteira de suas caixas envolventes. O tomate flexiona mantendo o volume entre as faces superior e inferior; o queijo tem maior resistência à compressão para conservar suas dobras. As carnes têm resistência maior para acomodar os contatos mantendo o volume e o formato. O movimento físico é vertical, mantendo os centros horizontais e as rotações escolhidas. A simulação para quando estabiliza; movimento reduzido calcula a posição de repouso sem exibir a queda.

As rodelas de tomate têm diâmetros uniformes e são distribuídas sem sobreposição em grupos de até três. A face inferior do pão superior pode ceder nos pontos de apoio; a cúpula e o gergelim acompanham a translação do pão.

O bacon mantém o volume da malha fechada original, ganha largura e curvas mais largas, e suas pontas ficam contidas na área dos pães. As cópias usam os mapas originais com acabamento mais suave.

Cada alteração de quantidade sorteia uma rotação horizontal para cada porção. As peças giram ao redor do próprio centro, mantendo os lugares nas camadas; fatias consecutivas recebem ângulos distintos. Abrir ou fechar o editor mantém esses ângulos. Voltar às quantidades iniciais pelos controles também mantém a variação; **Restaurar original** recupera as orientações padrão e recalcula a acomodação.

O bacon também recebe pequenas inclinações aleatórias nos outros dois eixos. Fatias consecutivas evitam alinhamentos paralelos, inclusive após meia-volta; a contenção nas bordas considera a orientação completa antes da acomodação física.

O editor mede as malhas já acomodadas no espaço do hambúrguer para separar todas as camadas com o mesmo vão, inclusive ao abrir durante a queda. As posições anteriores à física não são usadas para calcular essa abertura.

A queda roda a 3×, mantendo os subpassos fixos da física. O movimento comum de cada peça fica no grupo; só as deformações locais atualizam os vértices, com frequência limitada e atualização final exata. As normais são transformadas pelo gradiente da deformação e os limites de visibilidade vêm da faixa de deslocamento, evitando recalcular triângulos e percorrer todos os vértices para caixas e esferas a cada quadro.

Durante a acomodação, o enquadramento usa os limites atuais da pilha, derivados dos dados já calculados pela física. A visualização diminui imediatamente se necessário para conter o primeiro quadro e cresce suavemente conforme a pilha compacta, com o centro atualizado durante a queda. Esse ajuste não exige percorrer as malhas por quadro.

As cópias temporárias da geometria recebem a deformação dos contatos, inclusive na montagem inicial. O solver mantém as superfícies em contato sem interpenetração nos pontos amostrados. Ligações diagonais e um apoio inferior evitam que amostras de pontas isoladas caiam indefinidamente. Reabrir o editor separa as peças mantendo suas malhas. Alface, queijo e tomate mantêm seus triângulos e UVs. O GLB original permanece inalterado.

Teste do editor com o asset real: `node --test scripts/burger-editor.test.mjs`. Verifica as oito camadas originais, as 32 seleções, contagens individuais, intercalação de carne e queijo, rotações, convergência dos contatos físicos, repouso e restauração exata do original. Inclui três e cinco folhas acomodadas, identidade das malhas entre edição e conclusão, preservação das dobras e UVs do queijo, distribuição e flexão do tomate com espessura visível e contato da face inferior do pão.

## Modelo e texturas

A fonte é `../Burger/burger.blend`, na pose salva pelo autor (quadro 276). `scripts/restore-original-model.py` gera mapas separados de cor, rugosidade e normais para cada peça, converte o deslocamento do material da carne em geometria e realiza as 300 instâncias originais de gergelim. Exporta somente o hambúrguer, sem piso, câmeras e batatas da demonstração. A exportação fixa o quadro atual para manter os ingredientes montados.

O navegador carrega `public/models/burger-original.glb`, com as texturas incorporadas. Os mapas também ficam em `public/models/original-textures/`. O manifesto `public/models/burger-original-manifest.json` registra a origem e os hashes. O `.blend` original não é sobrescrito.

A aparência é uma conversão PBR dos materiais originais; a iluminação do navegador pode diferir do render de apresentação do autor. O ambiente de estúdio do React Bits exige conexão na primeira carga.

`src/components/burger-materials.mjs` calibra os dois materiais da carne para a visualização web: o shader original usa espalhamento subsuperficial completo, ausente no PBR padrão do GLB. A calibração preserva os mapas originais, compensa a resposta difusa, reduz o excesso de reflexos e suaviza o relevo. As propriedades ópticas usam o IOR e o nível especular do `.blend`. Essa calibração não altera geometria nem arquivos de textura.

O bacon recebe um acabamento levemente acetinado para reduzir a aparência seca, mantendo seus mapas originais.

Para repetir a exportação, usando o módulo oficial do Blender:

```powershell
uv run --python 3.11 --with bpy==4.5.0 python -u scripts/restore-original-model.py
```

## Verificar e gerar produção

```powershell
node --test scripts/burger-editor.test.mjs scripts/viewer-rotation.test.mjs
npm run build
npm run lint
npm run preview
```

Modelo de Daan / BluePixelAnimations, conforme o `readme.txt` fornecido na pasta `Burger`.

# Site publicado

Endereço: https://crh535.github.io/burger-page/

O workflow `.github/workflows/pages.yml`, na raiz do repositório, instala as dependências, executa os testes e o lint, gera o build e publica apenas `burger page/dist` no GitHub Pages a cada push para `main`. Os caminhos dos arquivos usam a base do Vite para funcionar no subdiretório do site.


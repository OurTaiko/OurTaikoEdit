// Charts written by hand: what goes wrong while a chart is being written. Kept as strings, as
// line ends, BOMs and full-width characters are the point of some.
static class Cases
{
    const string Head = "TITLE:Case\nBPM:120\nOFFSET:-1.5\nWAVE:song.ogg\n\nCOURSE:Oni\nLEVEL:8\n";

    static string Block(string body, string headers = "") => Head + headers + "#START\n" + body + "#END\n";

    // Small ones of every kind of answer, kept in the repositories.
    public static IEnumerable<(string, string)> Golden()
    {
        yield return ("golden-plain", Block("1020304000000000,\n#GOGOSTART\n5000000800000000,\n#GOGOEND\n7[12]000080,\n#SCROLL 1.5\n#BPMCHANGE 180\n1122,\n#MEASURE 3/4\n102010,\n#BARLINEOFF\n,\n"));
        yield return ("golden-branches", Block(
            "1000,\n#SECTION\n#BRANCHSTART p,50,80\n#SCROLL 1.2\n#N\n1000,\n1010,\n#E\n#SCROLL 2\n2000,\n2020,\n#M\n3000,\n3030,\n#LEVELHOLD\n#BRANCHEND\n#DELAY 0.5\n7008,\n#BRANCHSTART r, 5, 15\n#E\n1,\n1,\n#M\n2,\n#BRANCHEND\n9000,\n0008,\n",
            "BALLOON:7\nBALLOONNOR:5,6\nBALLOONMAS:8\n"));
        yield return ("golden-broken", "\uFEFFTITLE:Broken\r\nBPM:x\r\nCOURSE:Oni\r\nLEVEL:12\r\nBALLOON:5,a\r\n#START P3\r\n10a0E8, // stray\r\n#SCORLL 2\r\n#MEASURE 4\r\n/* a\r\nb */5000,\r\n1[3],\r\n7[,\r\n#N\r\n#BRANCHSTART p,1\r\n#N\r\n1\r\n#E\r\n5000,\r\n#BRANCHEND\r\n#BRANCHEND\r\n#BPMCHANGE 0\r\n11111,\r\nTITLE:in\r\n#START\r\n1000");
        yield return ("golden-two-players", "TITLE:Two\nTITLEJA:二人\nSUBTITLE:--sub\nLYRICS: a.lrc , b.lrc,\nBGMOVIE:movie.mp4\nMOVIEOFFSET:-0.25\nBGIMAGE: back.png \nSCENEPRESET: night \n// COURSE:Easy\nCOURSE:3\nSTYLE:Double\nLEVEL:7\n#START P1\n#bmscroll\n1111,\n#END\n#start p2\n2222,\n#SUDDEN 2 1\n12,\n#end\nCOURSE:Edit\nLEVEL:10\nBALLOON:3\n#START\n70080000,\n70080000,\nC0G0F0A0,\n#JPOSSCROLL 1 100 1\n#LANE_ALPHA 50 500\nB000,\n#END\n");
    }

    public static IEnumerable<(string, string)> Broken()
    {
        yield return ("empty", "");
        yield return ("blank", " \r\n\t\n");
        yield return ("words", "hello\nworld 1234\n");
        yield return ("headers-only", Head);
        yield return ("bom-only", "\uFEFF");
        yield return ("start-only", "#START");
        yield return ("end-first", "#END\n" + Block("1,\n") + "#END\n#BRANCHEND\n");
        yield return ("no-end", Head + "#START\n1000,\n2000,\n");
        yield return ("no-end-then-course", Head + "#START\n1000,\n20\nCOURSE:Hard\nLEVEL:5\n#START\n1000,\n#END\n");
        yield return ("no-end-then-start", Head + "#START P1\n1000,\n#START P2\n1000,\n#END\n");
        yield return ("no-last-comma", Block("1000,\n1000\n"));
        yield return ("bad-bpm", Block("1000,\n#BPMCHANGE\n1,\n#BPMCHANGE abc\n1,\n#BPMCHANGE -3\n1,\n#BPMCHANGE 1e400\n1,\n").Replace("BPM:120", "BPM:-1"));
        yield return ("bad-commands", Block("#MEASURE\n1,\n#MEASURE 4\n1,\n#MEASURE 0/4\n1,\n#MEASURE 4/0\n1,\n#MEASURE -4/4\n1,\n#SCROLL\n1,\n#SCROLL x\n1,\n#SCROLL 1+2i+3i\n1,\n#DELAY\n1,\n#DELAY x\n1,\n#DELAY -9999\n1,\n#SUDDEN 1\n1,\n#JPOSSCROLL 1\n1,\n#LANE_ALPHA\n1,\n"));
        yield return ("unknown-commands", Block("#SCROL 1\n#GOGOSTRT\n#BPMCHANG 3\n#MEASUER 4/4\n#X\n#\n# SCROLL 1\n#END1\n#BRANCHSTAR p,1,2\n#ＳＣＲＯＬＬ 2\n1000,\n"));
        yield return ("unclosed-rolls", Block("5000,\n1000,\n6000,\n5000,\n8000,\n7000,\n9000,\n0009,\n8,\n500\n#GOGOSTART\n0,\n6\n", "BALLOON:1\n"));
        yield return ("balloon-counts", Block("7008,\n7[0]008,\n7[-1]08,\n7[x]08,\n7[ 12 ]08,\n7[99999999999]8,\n7[3,\n]08,\n1[2]0,\n[3]7,\n9[5]8,\n7 [4] 8,\n", "BALLOON:3,,x,4\nBALLOONNOR:1,2\nBALLOONEXP:0\n"));
        yield return ("strange-notes", Block("1x2y,\n１２３,\nABCDEFG,\nabc,\n1 2\t3　4,\n漢字,\n\"',\n1，2,\n"));
        yield return ("full-width", "ＴＩＴＬＥ：x\nTITLE：y\nTITLE:全角　タイトル\nCOURSE：Oni\nCOURSE:Ｏｎｉ\nLEVEL:８\n＃START\n#START\n１０００，\n1000,\n#END\n");
        yield return ("comments", Block("10/* two\nlines */20,\n//1000,\n1/**/0//x\n0/*\n*/0,\n#SCROLL /* x */ 2\n#SCROLL 2//x\n1000,/*open\n2000,\n"));
        yield return ("comment-around-end", Head + "#START\n1000,\n/*\n#END\n*/\n2000,\n#END // done\n1000,\n");
        yield return ("cr-lines", Block("1000,\n#GOGOSTART\n2000,\n").Replace("\n", "\r"));
        yield return ("mixed-lines", Block("1000,\r\n#GOGOSTART\r2000,\n\r\r\n3000,\n"));
        yield return ("nbsp", Block("\u00A01000,\u00A0\n\u2003#SCROLL\u20032\n#SCROLL\u00A02\n1\u200B0,\n\u30001000,\n"));
        yield return ("surrogates", "TITLE:😀🥁\nCOURSE:Oni\nLEVEL:3\n#START\n1😀00,\n#SCORL 😀\n1000, // 😀\n#END\n");
        yield return ("refused-course", "TITLE:Tower\nCOURSE:Tower\nLEVEL:3\n#START\n1000,\n#END\nCOURSE:Oni\nLEVEL:0\n#START\n1000,\n#END\n");
        yield return ("written-twice", Block("1000,\n") + "COURSE:3\n#START\n2000,\n#END\nCOURSE:ONI\nLEVEL:9\n#START\n2000,\n#END\nCOURSE:Oni\n#START\n#END\n");
        yield return ("levels", "COURSE:Easy\nLEVEL:x\n#START\n1,\n#END\nCOURSE:Normal\nLEVEL:-1\n#START\n1,\n#END\nCOURSE:Hard\nLEVEL:8.7\n#START\n1,\n#END\nCOURSE:Oni\nLEVEL:\n#START\n1,\n#END\nCOURSE:Edit\nLEVEL:10.9\n#START\n1,\n#END\n");
        yield return ("branch-order", Block("#BRANCHSTART p,50,80\n1000,\n#M\n1000,\n#N\n1000,\n#N\n2000,\n#E\n3000,3000,\n#BRANCHSTART d,1,2\n#N\n10\n#E\n10,\n#BRANCHEND\n1000,\n#N\n#BRANCHSTART\n#N\n1,\n#BRANCHEND\n#BRANCHSTART q,1,2\n#E\n1,\n"));
        yield return ("branch-rolls", Block("5000,\n#BRANCHSTART r,1,2,l\n#N\n0008,\n#E\n8,\n#M\n0,\n#BRANCHEND\n6000,\n#BRANCHSTART RB,1,2,m\n#N\n0,\n#E\n1,\n#BRANCHEND\n8,\n#BRANCHSTART s,1000,2000\n#N\n7000,\n#E\n5,\n#M\n9[4]08,\n#BRANCHEND\n0008,\n", "BALLOONNOR:4\n"));
        yield return ("branch-commands", Block("#SCROLL 2\n#BRANCHSTART p,1,2\n#GOGOSTART\n#N\n#SCROLL 1\n1000,\n#GOGOEND\n#E\n1000,\n#LANE_ALPHA 50 -500\n#BPMCHANGE 90\n#M\n#DELAY 1\n10#x\n00,\n#BRANCHEND\n#SCROLL 3\n#BARLINEOFF\n"));
        yield return ("tempo-in-measure", Block("10\n#BPMCHANGE 60\n00\n#DELAY 0.25\n00\n#DELAY -0.1\n#MEASURE 3/4\n01,\n1001,\n#BPMCHANGE 240\n,\n,\n000000,\n#MEASURE 7/8\n1000000,\n#MEASURE 1/3\n1,\n"));
        yield return ("odd-slots", Block("10000,\n1000000,\n0000000,\n11111111111111,\n#MEASURE 5/4\n11111,\n1111111111,\n#MEASURE 31/16\n1111111111111111111111111111111,\n#MEASURE 1.5/4\n111,\n"));
        yield return ("split-and-join", Block("1000,\n2000,\n102,\n10201020,\n#MEASURE 3/4\n111,\n 12 ,\n1000, 2000,\n#MEASURE 0.3/1.1\n12,\n12,\n1\n2,\n7008,\n7008,\n7[3]008,\n1,\n,\n,\n", "BALLOON:3\n"));
        yield return ("format", "title:lower\ncourse:oni\nlevel:3\nballoon:4\n#start\n1000000010000000,\n#gogostart\n10,\n#GoGoEnd\n1020,\n102,\n7008,\n#scroll 1\n12\n#measure 3/4\n34,\n100000000001,\n12,\n#end\n");
        yield return ("signatures", "#START P\n#BRANCHSTART p, 1 ,2\n#JPOSSCROLL 1 2  3 4\n#SCROLL \n#SUDDEN 1\t2\n#LANE_ALPHA 50% 5 // x\n#GOGOSTART \n#BRANCHSTART /* x */ p,1,2\n");
        yield return ("start-forms", "COURSE:Oni\nLEVEL:3\n#STARTP1\n1,\n#END\n#START p1\n1,\n#END\n#START P1 \n1,\n#END\n#START  P2 x\n1,\n#END\n#STARTING\n1,\n#ENDING\n");
        yield return ("sound-header-in-block", Block("1000,\nBPM:140\n2000,\nLEVEL:3\nSCROLL:2\n:\nBALLOON:5\n7008,\n"));
        yield return ("tiny-bpm", Block("#BPMCHANGE 0.0001\n1,\n#MEASURE 1/100000\n1111,\n#BPMCHANGE 999999\n11,\n"));
        yield return ("first-token-count", Block("[1][2]1,\n"));
        yield return ("too-fine", Block("1,\n#BPMCHANGE 1e300\n1,\n"));
    }
}

package com.parrotbook.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ParrotbookFiles.class);
        super.onCreate(savedInstanceState);
    }
}
